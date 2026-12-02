FROM python:3.13-slim AS build
WORKDIR /src
COPY pyproject.toml ./
COPY ohp/ ohp/
COPY public/ public/
RUN pip wheel --no-cache-dir --wheel-dir /wheels .

FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY --from=build /wheels /wheels
RUN pip install --no-cache-dir --no-index --find-links=/wheels ohp-lab-fortune && rm -rf /wheels
COPY tests/test_postgres.py /opt/ohp/checks/test_postgres.py
USER 10001:10001
EXPOSE 8000
CMD ["gunicorn","--bind=0.0.0.0:8000","--workers=2","--threads=2","ohp.web:create_app()"]
