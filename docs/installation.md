# Установка OHP.EXE на Linux-сервере

Результат установки — профиль Minikube `ohp-lab`, три реплики основного сайта, закрытая мастерская и PostgreSQL с постоянным томом. Браузер на Mac подключается через SSH. Для первого запуска достаточно ключа SSH. Пароль мастерской создаёт скрипт. Генератор работает в режиме `stub`.

## 1. Проверить доступ с Mac

В Терминале задайте адрес сервера и путь к ключу. Переменные ниже используются в командах для Mac. Замените `SERVER_IP` своим адресом.

```sh
server=geminiapp@SERVER_IP
key="$HOME/.ssh/id_ed25519_geminiapp"
ssh -o IdentitiesOnly=yes -i "$key" "$server" 'whoami; cat /etc/os-release; uname -m; nproc; free -h; df -h /'
```

При первом входе сверьте отпечаток ключа хоста с данными администратора. Ожидаемое имя пользователя — `geminiapp`. Для Minikube нужны как минимум два доступных процессорных ядра, 2 ГБ свободной памяти и 20 ГБ диска. Оставьте дополнительную память для сборки образа и соседних сервисов. [Требования Minikube](https://minikube.sigs.k8s.io/docs/start/)

## 2. Подготовить сервер

На сервере нужны Bash, tar, OpenSSL, работающий Docker Engine, Minikube, kubectl и Helm с поддержкой OCI. Установите недостающие инструменты для дистрибутива и архитектуры из шага 1. Для Ubuntu используйте репозиторий Docker из инструкции производителя. Minikube и kubectl публикуют отдельные сборки для amd64 и arm64. [Docker Engine](https://docs.docker.com/engine/install/) · [Minikube для Linux](https://minikube.sigs.k8s.io/docs/start/) · [kubectl для Linux](https://kubernetes.io/docs/tasks/tools/install-kubectl-linux/) · [Helm](https://helm.sh/docs/intro/install/)

Войдите на сервер командой `ssh -i "$key" "$server"`. Выполните проверки от пользователя, который будет запускать проект.

```sh
docker info
minikube version
kubectl version --client
helm version
openssl version
```

Если Docker отвечает `permission denied`, настройте доступ для пользователя с администратором и повторите проверку после нового входа. Для установки кластеру нужен исходящий HTTPS к реестрам образов, GitHub Container Registry и PyPI. После проверки вернитесь на Mac командой `exit`.

## 3. Перенести коммит и развернуть

Выполните на Mac из Git-репозитория проекта. В исходной папке разработки он находится в подкаталоге `github-public`. Ветка `flask-minikube` содержит приложение и манифесты. Команда переносит только файлы коммита. Публиковать ветку на GitHub для этого не требуется.

```sh
cd ~/Downloads/ohp-lab-fortune/github-public
release=$(git rev-parse --verify 'flask-minikube^{commit}')
git archive --format=tar.gz -o "/tmp/ohp-$release.tar.gz" "$release" &&
ssh -i "$key" "$server" "mkdir -p ~/ohp/releases/$release" &&
scp -i "$key" "/tmp/ohp-$release.tar.gz" "$server:ohp/releases/$release/source.tar.gz" &&
ssh -i "$key" "$server" "cd ~/ohp/releases/$release && tar -xzf source.tar.gz && ./scripts/minikube.sh"
```

Скрипт собирает образ, создаёт секреты при первом запуске, ждёт PostgreSQL, запускает интеграционные тесты и миграции, затем проверяет основной сайт через Ingress. Признак успешного завершения — сообщение `Application ready`.

## 4. Открыть сайт и мастерскую на Mac

Откройте **два терминала на Mac**. В каждом задайте `server` и `key` из шага 1. В первом также перейдите в каталог Git из шага 3. Оставьте обе SSH-команды работающими, пока пользуетесь сайтом.

Основной сайт, первый терминал:

```sh
release=$(git rev-parse --verify 'flask-minikube^{commit}')
ssh -o ExitOnForwardFailure=yes -i "$key" -L 127.0.0.1:8080:127.0.0.1:8080 "$server" "~/ohp/releases/$release/scripts/open-minikube.sh"
```

Мастерская, второй терминал:

```sh
ssh -i "$key" "$server" "kubectl --context ohp-lab -n ohp get secret ohp-studio-login -o jsonpath='{.data.STUDIO_PASSWORD}' | openssl base64 -d -A; echo"
ssh -o ExitOnForwardFailure=yes -i "$key" -L 127.0.0.1:8081:127.0.0.1:8081 "$server" 'kubectl --context ohp-lab -n ohp port-forward --address 127.0.0.1 service/ohp-studio 8081:80'
```

Откройте основной сайт по адресу **http://ohp.localhost:8080/** и мастерскую по адресу **http://127.0.0.1:8081/**. В мастерской введите пароль, выведенный во втором терминале. Если имя основного сайта не разрешается, добавьте на Mac строку `127.0.0.1 ohp.localhost` в `/etc/hosts`. Остановка туннелей через Ctrl+C закроет доступ из браузера, приложения продолжат работать.

## 5. Проверить результат

На Mac при открытых туннелях:

```sh
curl --fail --resolve ohp.localhost:8080:127.0.0.1 http://ohp.localhost:8080/ready
curl --fail -o /dev/null http://127.0.0.1:8081/login
```

На сервере проверьте реплики и создайте пробный черновик. Команда записывает PNG в новый временный каталог текущего пользователя. Подмена фотографии в мастерской должна изменить референс на следующем запуске.

```sh
kubectl --context ohp-lab -n ohp get deployments,pods,pvc
preview_dir=$(mktemp -d)
kubectl --context ohp-lab -n ohp exec deployment/ohp -- sh -ec '
  d=$(mktemp -d)
  trap '\''rm -rf "$d"'\'' EXIT
  echo "Святой Плюссер принимает лабораторную" > "$d/scene.txt"
  ohp render-meme --studio --prompt-file "$d/scene.txt" --output "$d/draft.png" >&2
  cat "$d/draft.png"
' > "$preview_dir/draft.png" && file "$preview_dir/draft.png"
```

Ожидайте `3/3` готовых реплик у `ohp`, `1/1` у `ohp-studio`, состояние `Bound` у тома и PNG размером 1024×1024. Заглушка работает без ключа Gemini. Настройки новостей, настоящей генерации и Telegram описаны в [README](../README.md).

## Обновление и диагностика

Перед обновлением сделайте резервную копию. На сервере выполните следующие команды и перенесите созданный архив в закрытое хранилище вне узла. Архив содержит в том числе загруженные фото и переписку.

```sh
umask 077
backup_dir=$(mktemp -d)
kubectl --context ohp-lab -n ohp exec statefulset/postgres -- pg_dump -U postgres -d ohp -Fc > "$backup_dir/ohp.dump" &&
kubectl --context ohp-lab -n ohp exec -i statefulset/postgres -- pg_restore --list < "$backup_dir/ohp.dump" > /dev/null &&
echo "$backup_dir/ohp.dump"
```

После нового коммита повторите шаги 3–5. Тот же профиль сохраняет PVC и существующие пароли. Для остановки кластера используйте `minikube stop -p ohp-lab`, для запуска — `minikube start -p ohp-lab`. Удаление профиля может уничтожить данные.

Если развёртывание остановилось, на сервере выполните:

```sh
minikube status -p ohp-lab
kubectl --context ohp-lab -n ohp get pods,jobs,pvc
kubectl --context ohp-lab -n ohp get events --sort-by=.metadata.creationTimestamp
```

Для ошибки Job найдите его имя в выводе и откройте `kubectl --context ohp-lab -n ohp logs job/ИМЯ -c verify` или `-c initialize`. При ошибке запуска Pod проверьте `kubectl --context ohp-lab -n ohp describe pod ИМЯ`. Если браузер показывает 404 на основном сайте, проверьте имя `ohp.localhost` и работу обоих концов туннеля на порту 8080.
