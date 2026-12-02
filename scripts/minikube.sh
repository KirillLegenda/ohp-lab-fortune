#!/usr/bin/env bash
# Deploy only to the named local profile. Keep database credentials stable across releases.
set -euo pipefail
cd "$(dirname "$0")/.."
profile=ohp-lab
for binary in minikube docker kubectl helm openssl; do
  command -v "$binary" >/dev/null || { echo "Missing dependency: $binary" >&2; exit 1; }
done
minikube start --profile "$profile" --driver=docker
k=(kubectl --context "$profile")
"${k[@]}" create namespace ohp --dry-run=client -o yaml | "${k[@]}" apply -f -
app=("${k[@]}" --namespace ohp)
helm upgrade --install ohp-ingress oci://ghcr.io/nginx/charts/nginx-ingress --version 2.9.1 \
  --kube-context "$profile" --namespace ohp-ingress --create-namespace --wait \
  --set controller.service.type=ClusterIP
for pair in 'postgres-admin password' 'ohp-db PGPASSWORD' 'ohp-studio-login STUDIO_PASSWORD'; do
  read -r name key <<< "$pair"
  if [[ -z "$("${app[@]}" get secret "$name" --ignore-not-found -o name)" ]]; then
    openssl rand -hex 32 | tr -d '\n' | "${app[@]}" create secret generic "$name" --from-file="$key=/dev/stdin"
  fi
done
# Unique tag prevents any replica reusing an old local image after an update.
tag=$(date -u +%Y%m%d%H%M%S)-$(openssl rand -hex 3)
minikube --profile "$profile" image build -t "ohp-local:$tag" .
"${app[@]}" apply -f deploy/minikube/database.yaml -f deploy/minikube/service.yaml
"${app[@]}" rollout status statefulset/postgres --timeout=240s
job=$(sed "s/ohp-local:BUILD/ohp-local:$tag/g" deploy/minikube/initialize.yaml | "${app[@]}" create -f - -o name)
if ! "${app[@]}" wait --for=condition=complete "$job" --timeout=180s; then
  "${app[@]}" logs "$job" -c verify >&2 || true
  "${app[@]}" logs "$job" -c initialize >&2 || true
  exit 1
fi
sed "s/ohp-local:BUILD/ohp-local:$tag/g" deploy/minikube/web.yaml | "${app[@]}" apply -f -
"${app[@]}" rollout status deployment/ohp --timeout=180s
sed "s/ohp-local:BUILD/ohp-local:$tag/g" deploy/minikube/studio.yaml | "${app[@]}" apply -f -
"${app[@]}" rollout status deployment/ohp-studio --timeout=180s
ingress_service=$("${k[@]}" -n ohp-ingress get service -l app.kubernetes.io/instance=ohp-ingress -o jsonpath='{.items[0].metadata.name}')
"${app[@]}" exec -i deployment/ohp -- python - "$ingress_service.ohp-ingress.svc" < scripts/check-ingress.py
echo 'Application ready. To open the ingress, run scripts/open-minikube.sh'
