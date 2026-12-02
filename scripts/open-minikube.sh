#!/usr/bin/env bash
set -euo pipefail
k=(kubectl --context ohp-lab -n ohp-ingress)
service=$("${k[@]}" get service -l app.kubernetes.io/instance=ohp-ingress -o jsonpath='{.items[0].metadata.name}')
echo 'Open http://ohp.localhost:8080/ (Host: ohp.localhost). Ctrl-C closes the tunnel.'
exec "${k[@]}" port-forward "service/$service" 8080:80 --address 127.0.0.1
