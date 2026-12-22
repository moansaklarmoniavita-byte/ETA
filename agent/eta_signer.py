"""ETA v1.0 Canonicalization, OAuth2 client, and PKCS#11 CAdES-BES signing helpers.

Follows Egyptian Tax Authority (ETA) SDK v1.0 serialization rules:
- Object keys serialized uppercase without whitespace
- Array items prefixed by parent key name
- Strings quoted directly as UTF-8
- Numbers formatted without unnecessary trailing formatting changes
- Signed with hardware USB Token (e-Seal) via PKCS#11 into CAdES-BES CMS SignedData (Base64)
"""
import base64
import hashlib
import json
import os
import time
from datetime import datetime, timezone
from typing import Any, Tuple

import requests

ETA_URLS = {
    "production": {
        "id": "https://id.eta.gov.eg",
        "api": "https://api.invoicing.eta.gov.eg",
    },
    "preprod": {
        "id": "https://id.preprod.eta.gov.eg",
        "api": "https://api.preprod.invoicing.eta.gov.eg",
    },
}

DEFAULT_PKCS11_CANDIDATES = [
    r"C:\Windows\System32\eps2003csp11.dll",
    r"C:\Windows\SysWOW64\eps2003csp11.dll",
    r"C:\Windows\System32\SignatureP11.dll",
    r"C:\Windows\System32\eTPKCS11.dll",
    r"C:\Windows\System32\dkck201.dll",
]


def detect_pkcs11_library() -> str:
    for p in DEFAULT_PKCS11_CANDIDATES:
        if os.path.exists(p):
            return p
    return ""


def _serialize_value(value: Any, parent_key: str = "") -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return f'"{str(value).lower()}"'
    if isinstance(value, (int, float)):
        return f'"{value}"'
    if isinstance(value, str):
        escaped = value.replace("\\", "\\\\").replace('"', '\\"')
        return f'"{escaped}"'
    if isinstance(value, list):
        parts = []
        for item in value:
            parts.append(f'"{parent_key.upper()}"')
            parts.append(_serialize_value(item, parent_key))
        return "".join(parts)
    if isinstance(value, dict):
        parts = []
        for k, v in value.items():
            if k == "signatures":
                continue
            parts.append(f'"{str(k).upper()}"')
            parts.append(_serialize_value(v, str(k)))
        return "".join(parts)
    return f'"{str(value)}"'


def canonicalize_document(doc: dict) -> bytes:
    """Serialize an ETA v1.0 document dict (without signatures) into canonical UTF-8 bytes."""
    clean = {k: v for k, v in doc.items() if k != "signatures"}
    parts = []
    for k, v in clean.items():
        parts.append(f'"{str(k).upper()}"')
        parts.append(_serialize_value(v, str(k)))
    return "".join(parts).encode("utf-8")


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _build_cades_bes_cms(parsed_cert: Any, cert_der: bytes, canonical_bytes: bytes, sign_fn) -> bytes:
    """Build a detached CAdES-BES CMS ContentInfo conforming to ITIDA/ETA v1.0."""
    from asn1crypto import cms, core, tsp, x509

    content_digest = hashlib.sha256(canonical_bytes).digest()
    cert_digest = hashlib.sha256(cert_der).digest()

    signing_cert_v2 = tsp.SigningCertificateV2(
        {
            "certs": [
                tsp.ESSCertIDv2(
                    {
                        "hash_algorithm": {"algorithm": "sha256"},
                        "cert_hash": cert_digest,
                        "issuer_serial": {
                            "issuer": [x509.GeneralName(name="directory_name", value=parsed_cert.issuer)],
                            "serial_number": parsed_cert.serial_number,
                        },
                    }
                )
            ]
        }
    )

    # ITIDA / ETA requires content_type = id-digestedData (1.2.840.113549.1.7.5)
    signed_attrs = cms.CMSAttributes(
        [
            cms.CMSAttribute({"type": "content_type", "values": ["digested_data"]}),
            cms.CMSAttribute({"type": "message_digest", "values": [content_digest]}),
            cms.CMSAttribute(
                {"type": "signing_time", "values": [cms.Time({"utc_time": datetime.now(timezone.utc)})]}
            ),
            cms.CMSAttribute({"type": "signing_certificate_v2", "values": [signing_cert_v2]}),
        ]
    )

    # Per RFC 5652, DER encode signedAttrs as SET OF (tag 0x31) before hashing/signing
    attrs_der = signed_attrs.dump()
    attrs_for_sig = b"\x31" + attrs_der[1:]
    raw_sig = bytes(sign_fn(attrs_for_sig))

    signer_info = cms.SignerInfo(
        {
            "version": "v1",
            "sid": cms.SignerIdentifier(
                {
                    "issuer_and_serial_number": cms.IssuerAndSerialNumber(
                        {"issuer": parsed_cert.issuer, "serial_number": parsed_cert.serial_number}
                    )
                }
            ),
            "digest_algorithm": {"algorithm": "sha256"},
            "signed_attrs": signed_attrs,
            # Match ITIDA/ETA portal signatureAlgorithm OID: sha256WithRSAEncryption (1.2.840.113549.1.1.11)
            "signature_algorithm": {"algorithm": "sha256_rsa"},
            "signature": core.OctetString(raw_sig),
        }
    )

    # RFC 5652 & ITIDA: SignedData version v3 with detached digested_data encapContentInfo
    signed_data = cms.SignedData(
        {
            "version": "v3",
            "digest_algorithms": [{"algorithm": "sha256"}],
            "encap_content_info": {"content_type": "digested_data"},
            "certificates": [cms.CertificateChoices({"certificate": parsed_cert})],
            "signer_infos": [signer_info],
        }
    )

    content_info = cms.ContentInfo({"content_type": "signed_data", "content": signed_data})
    return content_info.dump()


def sign_cades_bes_pkcs11(canonical_bytes: bytes, pkcs11_lib: str, pin: str, cert_label_filter: str = "") -> Tuple[str, str]:
    """Produce a Base64-encoded CAdES-BES signature using a local PKCS#11 USB Token.

    Returns (signature_base64, certificate_subject_summary).
    """
    if not pkcs11_lib or not os.path.exists(pkcs11_lib):
        raise FileNotFoundError(f"PKCS#11 library not found: {pkcs11_lib or '(not configured)'}")
    if not pin:
        raise ValueError("USB Token PIN is not configured locally.")

    import pkcs11
    from pkcs11 import Attribute, KeyType, Mechanism, ObjectClass
    from asn1crypto import x509

    lib = pkcs11.lib(pkcs11_lib)
    slots = lib.get_slots(token_present=True)
    if not slots:
        raise RuntimeError("No USB e-Token detected. Please plug in your token and retry.")

    token = slots[0].get_token()
    with token.open(user_pin=pin) as session:
        certs = list(session.get_objects({Attribute.CLASS: ObjectClass.CERTIFICATE}))
        if not certs:
            raise RuntimeError("No X.509 certificate found on the USB token.")

        chosen_cert = None
        chosen_der = None
        chosen_subject = ""
        for cert_obj in certs:
            der = bytes(cert_obj[Attribute.VALUE])
            parsed = x509.Certificate.load(der)
            subj = parsed.subject.human_friendly
            if cert_label_filter and cert_label_filter.lower() not in subj.lower():
                continue
            chosen_cert = cert_obj
            chosen_der = der
            chosen_subject = subj
            break
        if chosen_cert is None:
            chosen_cert = certs[0]
            chosen_der = bytes(chosen_cert[Attribute.VALUE])
            chosen_subject = x509.Certificate.load(chosen_der).subject.human_friendly

        cert_id = chosen_cert[Attribute.ID]
        priv_keys = list(
            session.get_objects(
                {Attribute.CLASS: ObjectClass.PRIVATE_KEY, Attribute.KEY_TYPE: KeyType.RSA, Attribute.ID: cert_id}
            )
        )
        if not priv_keys:
            priv_keys = list(session.get_objects({Attribute.CLASS: ObjectClass.PRIVATE_KEY, Attribute.KEY_TYPE: KeyType.RSA}))
        if not priv_keys:
            raise RuntimeError("Matching RSA private key not found on the USB token.")
        priv_key = priv_keys[0]

        parsed_cert = x509.Certificate.load(chosen_der)
        cms_der = _build_cades_bes_cms(
            parsed_cert,
            chosen_der,
            canonical_bytes,
            lambda payload: priv_key.sign(payload, mechanism=Mechanism.SHA256_RSA_PKCS),
        )
        return base64.b64encode(cms_der).decode("ascii"), chosen_subject


class EtaApiClient:
    def __init__(self, env: str, client_id: str, client_secret: str):
        if env not in ETA_URLS:
            env = "production"
        self.env = env
        self.id_base = ETA_URLS[env]["id"]
        self.api_base = ETA_URLS[env]["api"]
        self.client_id = client_id
        self.client_secret = client_secret
        self._token = ""
        self._expires_at = 0.0

    def get_token(self) -> str:
        if self._token and time.time() < self._expires_at - 60:
            return self._token
        resp = requests.post(
            f"{self.id_base}/connect/token",
            data={
                "grant_type": "client_credentials",
                "client_id": self.client_id,
                "client_secret": self.client_secret,
                "scope": "InvoicingAPI",
            },
            timeout=30,
        )
        resp.raise_for_status()
        payload = resp.json()
        self._token = payload["access_token"]
        self._expires_at = time.time() + int(payload.get("expires_in", 3600))
        return self._token

    def submit_document(self, signed_document: dict) -> dict:
        token = self.get_token()
        # Send raw UTF-8 JSON (ensure_ascii=False): requests' json= escapes Arabic
        # chars as \uXXXX (6 ASCII chars each), which makes ETA's schema validator
        # reject normal Arabic names (>200 escaped chars) with StringTooLong.
        body = json.dumps({"documents": [signed_document]}, ensure_ascii=False).encode("utf-8")
        resp = requests.post(
            f"{self.api_base}/api/v1.0/documentsubmissions",
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json; charset=utf-8",
            },
            data=body,
            timeout=45,
        )
        if resp.status_code not in (200, 202):
            raise RuntimeError(f"ETA submission HTTP {resp.status_code}: {resp.text[:600]}")
        return resp.json()

    def get_document_status(self, uuid: str) -> dict:
        token = self.get_token()
        resp = requests.get(
            f"{self.api_base}/api/v1.0/documents/{uuid}/details",
            headers={"Authorization": f"Bearer {token}"},
            timeout=30,
        )
        resp.raise_for_status()
        return resp.json()
