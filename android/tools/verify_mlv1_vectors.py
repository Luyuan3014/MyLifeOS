"""Verify the shared fictional MLV1 vector (android/mlv1-vectors.json) independently.

Requires: pip install argon2-cffi cryptography
Usage: python android/tools/verify_mlv1_vectors.py [path-to-json]
Offline peers can materialize a vault directory directly from the JSON:
  - vault.mlv <- bytes.fromhex(vault_mlv_hex)
  - for each item in initial_files + [appended_record]:
      write file f'{item["id_hex"]}.enc' <- bytes.fromhex(item["envelope_hex"])
Then opening that directory with password or recovery_key_hex should yield all
initial + appended records and the exact attachment bytes, and nothing else.
"""
import hashlib
import hmac
import json
import sys
from pathlib import Path

from argon2.low_level import hash_secret_raw, Type
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

MAGIC = b"MLV1"


def main() -> int:
    default_path = Path(__file__).resolve().parent.parent / "mlv1-vectors.json"
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else default_path
    vector = json.loads(path.read_text(encoding="utf-8"))
    assert vector["protocol"] == "MLV1" and vector["fictional"] is True

    params = vector["argon2id"]
    assert params == {"version": 19, "m_kib": 65536, "t": 3, "p": 4, "out_bytes": 32}

    salt = bytes.fromhex(vector["salt_hex"])
    master = bytes.fromhex(vector["master_key_hex"])
    recovery = bytes.fromhex(vector["recovery_key_hex"])
    password_bytes = vector["password"].encode("utf-8")

    assert len(salt) == 16 and len(master) == 32 and len(recovery) == 32
    assert master.hex() == vector["master_key_hex"]
    assert recovery.hex() == vector["recovery_key_hex"]
    assert password_bytes.hex() == vector["password_utf8_hex"]

    k = hash_secret_raw(
        secret=password_bytes,
        salt=salt,
        time_cost=params["t"],
        memory_cost=params["m_kib"],
        parallelism=params["p"],
        hash_len=params["out_bytes"],
        type=Type.ID,
        version=params["version"],
    )
    assert k.hex() == vector["k_hex"], "Argon2id K mismatch"

    vault = bytes.fromhex(vector["vault_mlv_hex"])
    header_h = bytes.fromhex(vector["header_h_hex"])
    assert vault == bytes.fromhex(header_h.hex() + vector["wrap_password_hex"] + vector["wrap_recovery_hex"])
    assert vault[:4] == MAGIC and vault[4:20] == salt

    n = int.from_bytes(vault[20:24], "big")
    assert 1 <= n <= 100000 and len(vault) == 24 + 32 * n + 120
    ids = [vault[24 + i * 32: 24 + (i + 1) * 32] for i in range(n)]
    assert ids == sorted(ids) and len(set(ids)) == n, "H IDs must be strictly increasing"

    wrap_k = bytes.fromhex(vector["wrap_password_hex"])
    wrap_r = bytes.fromhex(vector["wrap_recovery_hex"])
    assert AESGCM(k).decrypt(wrap_k[:12], wrap_k[12:], header_h + b"P") == master
    assert AESGCM(recovery).decrypt(wrap_r[:12], wrap_r[12:], header_h + b"R") == master

    items = vector["initial_files"] + [vector["appended_record"]]
    paths = set()
    for item in items:
        path_str = item["path"]
        path_bytes = path_str.encode("utf-8")
        oid = bytes.fromhex(item["id_hex"])
        sub = hmac.new(master, b"MLV1-name", hashlib.sha256).digest()
        expected_id = hmac.new(sub, path_bytes, hashlib.sha256).digest()
        assert expected_id == oid, f"ID mismatch for {path_str!r}"
        env = bytes.fromhex(item["envelope_hex"])
        assert env[:12].hex() == item["nonce_hex"]
        aad = MAGIC + salt + oid
        plain = AESGCM(master).decrypt(env[:12], env[12:], aad)
        sep = plain.index(b"\x00")
        assert plain[:sep] == path_bytes and path_str not in paths
        paths.add(path_str)
        assert plain[sep + 1:] == bytes.fromhex(item["raw_hex"]), f"raw bytes mismatch for {path_str!r}"

    initial_ids = {item["id_hex"] for item in vector["initial_files"]}
    assert ids == sorted(bytes.fromhex(x) for x in initial_ids)
    print(f"OK: verified MLV1 fictional vector ({n} initial objects, {len(items) - n} appended records)")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (AssertionError, InvalidTag, ValueError, KeyError) as exc:
        print(f"FAIL: {exc}", file=sys.stderr)
        sys.exit(1)
