// Attestation signing keys loaded from a keybox.xml.
//
// Implements the TA's `RetrieveCertSigningInfo` trait so that generated keys are
// attested with the batch keys from the configured keybox. A factory batch keybox
// carries both an RSA and an EC key and each attested key is signed with the matching
// algorithm; an RKP-extracted keybox carries only an EC P-256 key, so every leaf
// (RSA keys included) is signed with the EC key, exactly as a real RKP device does.
// At least one key must be present, but neither is individually required.

use base64::{engine::general_purpose, Engine as _};
use kmr_common::crypto::{ec, rsa, KeyMaterial};
use kmr_ta::device::{RetrieveCertSigningInfo, SigningAlgorithm, SigningKeyType};
use kmr_common::Error;
use kmr_wire::keymint;
use roxmltree::Document;
use x509_cert::der::asn1::ObjectIdentifier;
use x509_cert::der::Decode;
use x509_cert::Certificate;

const PROVISIONING_EXT_OID: ObjectIdentifier =
    ObjectIdentifier::new_unwrap("1.3.6.1.4.1.11129.2.1.30");

/// Per-algorithm signing key material plus its certificate chain.
#[derive(Clone)]
struct AlgoInfo {
    key: KeyMaterial,
    chain: Vec<keymint::Certificate>,
    /// True when the chain carries an RKP `provisioningInfo` whose verified boot state is not green
    /// (or cannot be read). That state is covered by Google's signature on the keybox certificate,
    /// so it is a property of the material and can only be avoided by choosing another chain.
    non_green_rkp: bool,
    /// What the chain's `provisioningInfo` states, for selection and the load-time audit log.
    provisioning: ProvisioningState,
    is_strongbox: bool,
    is_ec: bool,
}

/// RKP provisioning state carried by a keybox certificate chain.
#[derive(Clone, Debug, PartialEq, Eq)]
enum ProvisioningState {
    /// No `provisioningInfo` extension anywhere in the chain: a factory/batch keybox.
    None,
    /// RKP `provisioningInfo` present and every occurrence reports verified_boot_state=green.
    Green,
    /// RKP `provisioningInfo` reports a non-green state (orange/yellow/red) or cannot be decoded.
    NonGreen(String),
}

/// Signing information for the asymmetric key types we attest with. Each algorithm is optional; a
/// keybox must carry at least one, but an RKP-extracted keybox legitimately has only the EC key.
#[derive(Clone)]
pub struct CertSignInfo {
    rsa: Option<AlgoInfo>,
    ec: Option<AlgoInfo>,
    /// The security level this instance attests for; same-level chains outrank cleaner mismatched ones.
    prefer_strongbox: bool,
}

impl CertSignInfo {
    /// Choose the batch key for an attested key. Candidates are ranked by, in order of weight:
    ///
    /// 1. **security level match** — a StrongBox chain for a StrongBox TA, a TEE chain for a TEE TA.
    ///    A level-mismatched issuer is a deterministic contradiction between the issuer certificate
    ///    and the leaf's `attestationSecurityLevel`, so it outranks everything else.
    /// 2. **provisioning cleanliness** — a factory chain (no `provisioningInfo`) or a green RKP chain
    ///    over a non-green RKP chain (orange/yellow/red). A non-green state is fixed inside Google's
    ///    signed keybox certificate and is reported by detectors as an abnormal issuance state, so a
    ///    clean chain of the other algorithm is preferred when both target the same level.
    /// 3. **algorithm match** — EC for an EC-hinted key, RSA for an RSA-hinted one.
    ///
    /// Returns the key info plus whether the chosen key is EC, so callers stamp the signature fields
    /// for the key that actually signs rather than the key being attested. `new` guarantees at least
    /// one key exists, so a candidate is always present.
    fn pick(&self, prefer_ec: bool) -> (&AlgoInfo, bool) {
        fn rank(a: &AlgoInfo, is_ec: bool, prefer_strongbox: bool, prefer_ec: bool) -> i32 {
            let level = if a.is_strongbox == prefer_strongbox { 100 } else { 0 };
            let clean = if a.non_green_rkp { 0 } else { 10 };
            let algo = if is_ec == prefer_ec { 1 } else { 0 };
            level + clean + algo
        }
        let mut best: Option<&AlgoInfo> = None;
        for a in [self.ec.as_ref(), self.rsa.as_ref()].into_iter().flatten() {
            let better = match best {
                None => true,
                Some(b) => {
                    rank(a, a.is_ec, self.prefer_strongbox, prefer_ec)
                        > rank(b, b.is_ec, self.prefer_strongbox, prefer_ec)
                }
            };
            if better {
                best = Some(a);
            }
        }
        let a = best.expect("keybox has at least one signing key");
        (a, a.is_ec)
    }

    /// The batch signing key, its keybox certificate chain, and whether that key is EC. `prefer_ec`
    /// requests the algorithm matching the key being attested; when absent, the other key is used
    /// (an EC-only RKP keybox signs every leaf with its EC key). Patch mode re-signs a real
    /// attestation leaf with this key and appends this chain.
    pub fn batch(&self, prefer_ec: bool) -> (KeyMaterial, &[keymint::Certificate], bool) {
        let (a, is_ec) = self.pick(prefer_ec);
        (a.key.clone(), &a.chain, is_ec)
    }
}

impl CertSignInfo {
    /// Parse a keybox.xml string and extract the best RSA and/or EC signing keys/chains.
    ///
    /// - Algorithm names are matched case-insensitively (`rsa`, `ecdsa`, `ec`).
    /// - EC private keys may be SEC1 (`ECPrivateKey`) or PKCS#8 (`PrivateKeyInfo`);
    ///   RSA private keys may be PKCS#1 or PKCS#8.
    /// - Damaged entries (e.g. an EC key pasted into `<Key algorithm="rsa">`) are
    ///   skipped with a warning rather than rejecting the whole keybox.
    /// - When several `<Key>` blocks exist for one algorithm, prefer clean (non-
    ///   orange RKP) chains and ones whose certificate subject matches the level
    ///   being built (`prefer_strongbox`).
    pub fn new(keybox_xml: &str, prefer_strongbox: bool) -> Result<Self, String> {
        let doc = Document::parse(keybox_xml).map_err(|e| format!("keybox parse: {e:?}"))?;

        let mut rsa: Option<AlgoInfo> = None;
        let mut ec: Option<AlgoInfo> = None;
        let mut rsa_score = -1i32;
        let mut ec_score = -1i32;

        for node in doc
            .descendants()
            .filter(|n| n.has_tag_name("Key"))
        {
            let algo_attr = node.attribute("algorithm").unwrap_or("").trim();
            let is_rsa = algo_attr.eq_ignore_ascii_case("rsa");
            let is_ec = algo_attr.eq_ignore_ascii_case("ecdsa") || algo_attr.eq_ignore_ascii_case("ec");
            if !is_rsa && !is_ec {
                continue;
            }
            let parsed = parse_algo(node, if is_rsa { SigningAlgorithm::Rsa } else { SigningAlgorithm::Ec });
            let info = match parsed {
                Ok(i) => i,
                Err(e) => {
                    log::warn!(
                        "CertSignInfo: skipping unusable {} keybox entry: {}",
                        if is_rsa { "RSA" } else { "EC" },
                        e
                    );
                    continue;
                }
            };
            // Within one algorithm the level match dominates (+100) and a clean provisioning state
            // adds +10; `pick` applies the same ranking across algorithms with an algorithm bonus.
            let score = (if info.is_strongbox == prefer_strongbox { 100 } else { 0 })
                + (if info.non_green_rkp { 0 } else { 10 });
            if is_rsa {
                if rsa.is_none() || score >= rsa_score {
                    rsa_score = score;
                    rsa = Some(info);
                }
            } else if ec.is_none() || score >= ec_score {
                ec_score = score;
                ec = Some(info);
            }
        }

        if rsa.is_none() && ec.is_none() {
            return Err(
                "keybox: no usable <Key algorithm=\"rsa\"> or <Key algorithm=\"ecdsa\"> entry"
                    .to_string(),
            );
        }

        let info = CertSignInfo { rsa, ec, prefer_strongbox };
        // Every profile builds one TA per security level from the same keybox, so the chain is
        // described once per distinct keybox rather than once per TA.
        static LAST_LOGGED: std::sync::Mutex<u64> = std::sync::Mutex::new(0);
        let digest = crate::resign::fnv1a(keybox_xml.as_bytes()) ^ (u64::from(prefer_strongbox));
        let first = LAST_LOGGED.lock().map(|mut last| std::mem::replace(&mut *last, digest) != digest);
        if first.unwrap_or(true) {
            log::info!(
                "CertSignInfo::new: keybox parsed (sb={}, rsa={}, ec={}, rsa_sb={}, ec_sb={}, rsa_non_green_rkp={}, ec_non_green_rkp={}, rsa_provisioning={:?}, ec_provisioning={:?}) id={digest:016x}",
                prefer_strongbox,
                info.rsa.is_some(),
                info.ec.is_some(),
                info.rsa.as_ref().is_some_and(|a| a.is_strongbox),
                info.ec.as_ref().is_some_and(|a| a.is_strongbox),
                info.rsa.as_ref().is_some_and(|a| a.non_green_rkp),
                info.ec.as_ref().is_some_and(|a| a.non_green_rkp),
                info.rsa.as_ref().map(|a| &a.provisioning),
                info.ec.as_ref().map(|a| &a.provisioning),
            );
            for (label, candidate) in [("RSA", &info.rsa), ("EC", &info.ec)] {
                if let Some(a) = candidate {
                    if let ProvisioningState::NonGreen(state) = &a.provisioning {
                        log::warn!(
                            "CertSignInfo: selected {label} chain carries RKP provisioningInfo with verified_boot_state={state}; that state is sealed by Google's signature on the keybox certificate and cannot be rewritten. Detectors flag it as an abnormal issuance state. Prefer a green RKP or factory keybox; when one keybox offers several chains, the cleanest same-level chain is chosen automatically."
                        );
                    }
                }
            }
            if let Some(a) = &info.rsa {
                crate::resign::log_chain("keybox RSA chain", &a.chain);
            }
            if let Some(a) = &info.ec {
                crate::resign::log_chain("keybox EC chain", &a.chain);
            }
        } else {
            log::debug!(
                "CertSignInfo::new: keybox parsed (id={digest:016x}, chain already logged)"
            );
        }
        Ok(info)
    }
}

fn parse_algo(node: roxmltree::Node, algo: SigningAlgorithm) -> Result<AlgoInfo, String> {
    let name = match algo {
        SigningAlgorithm::Rsa => "RSA",
        SigningAlgorithm::Ec => "EC",
    };

    let priv_pem = node
        .children()
        .find(|n| n.has_tag_name("PrivateKey"))
        .ok_or_else(|| format!("{name}: missing PrivateKey"))?
        .text()
        .ok_or_else(|| format!("{name}: empty PrivateKey"))?;
    let mut key_der = decode_pem(priv_pem)?;

    let mut chain = Vec::new();
    for cert in node.descendants().filter(|n| n.has_tag_name("Certificate")) {
        let pem = cert.text().ok_or_else(|| format!("{name}: empty Certificate"))?;
        chain.push(keymint::Certificate { encoded_certificate: decode_pem(pem)? });
    }
    if chain.len() < 2 {
        return Err(format!("{name}: expected at least 2 certificates, found {}", chain.len()));
    }

    let is_ec = matches!(algo, SigningAlgorithm::Ec);
    let key = match algo {
        SigningAlgorithm::Rsa => {
            if let Some(pkcs1) = unwrap_pkcs8_octets(&key_der, RSA_ENCRYPTION_OID) {
                key_der = pkcs1;
            }
            if !is_valid_pkcs1_rsa(&key_der) {
                return Err(format!("{name}: private key is not a valid PKCS#1 RSAPrivateKey"));
            }
            KeyMaterial::Rsa(rsa::Key(key_der).into())
        }
        SigningAlgorithm::Ec => {
            if let Ok(km) = ec::import_pkcs8_key(&key_der) {
                km
            } else if let Ok(km) = ec::import_sec1_private_key(&key_der) {
                km
            } else {
                return Err(format!("{name}: neither PKCS#8 nor SEC1 EC key could be parsed"));
            }
        }
    };

    let provisioning = chain_provisioning_state(&chain);
    let non_green_rkp = matches!(&provisioning, ProvisioningState::NonGreen(_));
    let is_strongbox = chain_is_strongbox(&chain);
    Ok(AlgoInfo {
        key,
        chain,
        non_green_rkp,
        provisioning,
        is_strongbox,
        is_ec,
    })
}

const RSA_ENCRYPTION_OID: [u8; 9] = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01];

struct TlvSpan<'a> {
    tag: u8,
    value: &'a [u8],
    total: usize,
}

fn read_tlv(input: &[u8]) -> Option<TlvSpan<'_>> {
    if input.len() < 2 {
        return None;
    }
    let tag = input[0];
    let mut i = 1;
    let l0 = input[i];
    i += 1;
    let len = if l0 & 0x80 == 0 {
        usize::from(l0)
    } else {
        let n = usize::from(l0 & 0x7f);
        if n == 0 || n > 4 || input.len() < i + n {
            return None;
        }
        let mut v = 0usize;
        for &b in &input[i..i + n] {
            v = (v << 8) | usize::from(b);
        }
        i += n;
        v
    };
    let end = i.checked_add(len)?;
    if end > input.len() {
        return None;
    }
    Some(TlvSpan { tag, value: &input[i..end], total: end })
}

/// Structural check for a PKCS#1 `RSAPrivateKey`: SEQUENCE of at least 9 INTEGERs
/// starting with version 0 (or 1 for multi-prime).
fn is_valid_pkcs1_rsa(der: &[u8]) -> bool {
    let Some(seq) = read_tlv(der) else {
        return false;
    };
    if seq.tag != 0x30 || seq.total != der.len() {
        return false;
    }
    let mut rest = seq.value;
    let mut count = 0usize;
    while !rest.is_empty() {
        let Some(t) = read_tlv(rest) else {
            return false;
        };
        if t.tag != 0x02 || t.value.is_empty() {
            return false;
        }
        if count == 0 && t.value != [0x00] && t.value != [0x01] {
            return false;
        }
        count += 1;
        rest = &rest[t.total..];
    }
    count >= 9
}

/// If `der` is a PKCS#8 `PrivateKeyInfo` whose AlgorithmIdentifier OID equals
/// `expected_oid`, return the inner `privateKey` OCTET STRING bytes.
fn unwrap_pkcs8_octets(der: &[u8], expected_oid: [u8; 9]) -> Option<Vec<u8>> {
    let seq = read_tlv(der)?;
    if seq.tag != 0x30 {
        return None;
    }
    let ver = read_tlv(seq.value)?;
    if ver.tag != 0x02 || ver.value != [0x00] {
        return None;
    }
    let rest1 = &seq.value[ver.total..];
    let alg = read_tlv(rest1)?;
    if alg.tag != 0x30 {
        return None;
    }
    let oid = read_tlv(alg.value)?;
    if oid.tag != 0x06 || oid.value != expected_oid {
        return None;
    }
    let rest2 = &rest1[alg.total..];
    let oct = read_tlv(rest2)?;
    if oct.tag != 0x04 || oct.value.is_empty() {
        return None;
    }
    Some(oct.value.to_vec())
}

/// True when any certificate's subject DN names StrongBox (e.g. `O=StrongBox` or
/// `title=StrongBox`), distinguishing StrongBox batch certs from TEE ones.
fn chain_is_strongbox(chain: &[keymint::Certificate]) -> bool {
    for cert in chain {
        if let Ok(parsed) = Certificate::from_der(&cert.encoded_certificate) {
            let subj = parsed.tbs_certificate.subject.to_string().to_ascii_lowercase();
            if subj.contains("strongbox") {
                return true;
            }
        }
    }
    false
}

/// Classify the RKP provisioning state stated by any certificate in the chain.
///
/// A factory/batch chain carries no `provisioningInfo` extension at all (`None`). An RKP chain's
/// provisioning certificate carries OID 1.3.6.1.4.1.11129.2.1.30, a CBOR map whose key 8 is the
/// verified boot state recorded by Google's RKP server when the key was provisioned (`green`,
/// `yellow`, `orange`, `red`). Only an explicit `green` is clean. A provisioningInfo whose state
/// cannot be decoded is treated as non-green too: an unreadable state is not evidence of a clean
/// one, and a detector parsing the same extension may well succeed where this parser did not.
fn chain_provisioning_state(chain: &[keymint::Certificate]) -> ProvisioningState {
    let mut saw_provisioning = false;
    for cert in chain {
        let Ok(parsed) = Certificate::from_der(&cert.encoded_certificate) else {
            continue;
        };
        let Some(exts) = parsed.tbs_certificate.extensions.as_ref() else {
            continue;
        };
        for ext in exts.iter() {
            if ext.extn_id == PROVISIONING_EXT_OID {
                saw_provisioning = true;
                match cbor_provisioning_vb_state(ext.extn_value.as_bytes()) {
                    Some(state) if state.eq_ignore_ascii_case("green") => {}
                    Some(state) => return ProvisioningState::NonGreen(state.to_string()),
                    None => return ProvisioningState::NonGreen("unreadable".to_string()),
                }
            }
        }
    }
    if saw_provisioning {
        ProvisioningState::Green
    } else {
        ProvisioningState::None
    }
}

fn cbor_read_arg(bytes: &[u8], pos: &mut usize, info: u8) -> Option<u64> {
    if info < 24 {
        return Some(u64::from(info));
    }
    let width = match info {
        24 => 1usize,
        25 => 2usize,
        26 => 4usize,
        27 => 8usize,
        _ => return None,
    };
    let end = pos.checked_add(width)?;
    let slice = bytes.get(*pos..end)?;
    let mut v: u64 = 0;
    for &b in slice {
        v = (v << 8) | u64::from(b);
    }
    *pos = end;
    Some(v)
}

fn cbor_skip(bytes: &[u8], pos: &mut usize, depth: u8) -> Option<()> {
    if depth > 8 {
        return None;
    }
    let head = *bytes.get(*pos)?;
    *pos += 1;
    let major = head >> 5;
    let info = head & 0x1f;
    match major {
        0 | 1 => {
            cbor_read_arg(bytes, pos, info)?;
            Some(())
        }
        2 | 3 => {
            let len = usize::try_from(cbor_read_arg(bytes, pos, info)?).ok()?;
            let end = pos.checked_add(len)?;
            bytes.get(*pos..end)?;
            *pos = end;
            Some(())
        }
        4 => {
            let len = usize::try_from(cbor_read_arg(bytes, pos, info)?).ok()?;
            for _ in 0..len {
                cbor_skip(bytes, pos, depth + 1)?;
            }
            Some(())
        }
        5 => {
            let len = usize::try_from(cbor_read_arg(bytes, pos, info)?).ok()?;
            for _ in 0..len {
                cbor_skip(bytes, pos, depth + 1)?;
                cbor_skip(bytes, pos, depth + 1)?;
            }
            Some(())
        }
        6 => {
            cbor_read_arg(bytes, pos, info)?;
            cbor_skip(bytes, pos, depth + 1)
        }
        7 => {
            match info {
                0..=23 => Some(()),
                24 => {
                    bytes.get(*pos)?;
                    *pos += 1;
                    Some(())
                }
                25 => {
                    let end = pos.checked_add(2)?;
                    bytes.get(*pos..end)?;
                    *pos = end;
                    Some(())
                }
                26 => {
                    let end = pos.checked_add(4)?;
                    bytes.get(*pos..end)?;
                    *pos = end;
                    Some(())
                }
                27 => {
                    let end = pos.checked_add(8)?;
                    bytes.get(*pos..end)?;
                    *pos = end;
                    Some(())
                }
                _ => None,
            }
        }
        _ => None,
    }
}

/// Extract top-level CBOR unsigned integer key `8` (verified boot state text) from an RKP
/// `provisioningInfo` payload.
fn cbor_provisioning_vb_state(bytes: &[u8]) -> Option<&str> {
    let mut pos = 0usize;
    let head = *bytes.get(pos)?;
    pos += 1;
    if (head >> 5) != 5 {
        return None;
    }
    let info = head & 0x1f;
    let len = usize::try_from(cbor_read_arg(bytes, &mut pos, info)?).ok()?;
    for _ in 0..len {
        let key_head = *bytes.get(pos)?;
        let key_major = key_head >> 5;
        let key_info = key_head & 0x1f;
        let is_key8 = if key_major == 0 {
            pos += 1;
            cbor_read_arg(bytes, &mut pos, key_info)? == 8
        } else {
            cbor_skip(bytes, &mut pos, 1)?;
            false
        };
        if is_key8 {
            let val_head = *bytes.get(pos)?;
            pos += 1;
            if (val_head >> 5) == 3 {
                let v_info = val_head & 0x1f;
                let v_len = usize::try_from(cbor_read_arg(bytes, &mut pos, v_info)?).ok()?;
                let end = pos.checked_add(v_len)?;
                let slice = bytes.get(pos..end)?;
                return core::str::from_utf8(slice).ok();
            }
            return None;
        }
        cbor_skip(bytes, &mut pos, 1)?;
    }
    None
}

/// The base64 body of the PEM block `pem` means, armor stripped wherever it sits: keyboxes passed
/// through chat arrive with the markers and body collapsed onto one line, and `openssl ecparam
/// -genkey` puts an `EC PARAMETERS` block before the key. The block labelled as a private key wins,
/// else the first; text with no armor at all is taken as bare base64, as it always was.
fn pem_body(pem: &str) -> &str {
    const BEGIN: &str = "-----BEGIN ";
    let mut first: Option<&str> = None;
    let mut at = 0;
    while let Some(b) = pem[at..].find(BEGIN).map(|i| at + i) {
        let label_start = b + BEGIN.len();
        let Some(label_end) = pem[label_start..].find("-----").map(|i| label_start + i) else {
            break;
        };
        let label = pem[label_start..label_end].trim();
        let body_start = label_end + 5;
        let end_marker = format!("-----END {label}-----");
        let Some(end) = pem[body_start..].find(&end_marker).map(|i| body_start + i) else {
            break;
        };
        let body = &pem[body_start..end];
        if label.ends_with("PRIVATE KEY") {
            return body;
        }
        first.get_or_insert(body);
        at = end + end_marker.len();
    }
    first.unwrap_or(pem)
}

/// Strip PEM armor and all whitespace, then base64-decode. An empty result is refused here rather
/// than loaded: zero bytes are taken for a key and fail only at the first signing, with no hint why.
fn decode_pem(pem: &str) -> Result<Vec<u8>, String> {
    let b64: String = pem_body(pem).chars().filter(|c| !c.is_whitespace()).collect();
    if b64.is_empty() {
        return Err("empty PEM body".into());
    }
    general_purpose::STANDARD.decode(&b64).map_err(|e| format!("base64: {e:?}"))
}

impl RetrieveCertSigningInfo for CertSignInfo {
    fn signing_key(&self, key_type: SigningKeyType) -> Result<KeyMaterial, Error> {
        // kmr-ta derives the leaf's signature algorithm from the returned key material, so the EC
        // fallback for an RSA request on an EC-only keybox yields a correctly EC-signed leaf.
        let prefer_ec = matches!(key_type.algo_hint, SigningAlgorithm::Ec);
        Ok(self.pick(prefer_ec).0.key.clone())
    }

    fn cert_chain(&self, key_type: SigningKeyType) -> Result<Vec<keymint::Certificate>, Error> {
        let prefer_ec = matches!(key_type.algo_hint, SigningAlgorithm::Ec);
        Ok(self.pick(prefer_ec).0.chain.clone())
    }
}
