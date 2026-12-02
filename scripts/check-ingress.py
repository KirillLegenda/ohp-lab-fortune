"""Smoke test run inside the cluster after rollout, through the actual NGINX service."""

import json
import sys
import time
from http.client import HTTPConnection


def get(path, status):
    client = HTTPConnection(sys.argv[1], 80, timeout=5)
    try:
        client.request("GET", path, headers={"Host": "ohp.localhost"})
        response = client.getresponse()
        if response.status != status:
            raise RuntimeError(f"{path}: expected {status}, got {response.status}")
        return response.read()
    finally:
        client.close()


# Controller may take a moment to reconcile the ingress after the rollout.
for attempt in range(15):
    try:
        assert json.loads(get("/ready", 200))["ok"]
        assert b"vladdrop-tab" in get("/", 200)
        assert get("/memes/saint.webp", 200).startswith(b"RIFF")
        get("/api/queues", 404)
        break
    except (OSError, ValueError, AssertionError, RuntimeError):
        if attempt == 14:
            raise
        time.sleep(2)
print("Ingress, UI, database media and removed API verified.")
