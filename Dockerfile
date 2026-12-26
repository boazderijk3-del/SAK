# Eén container: de API serveert ook de gebouwde webapp (zie services/api/sak_api/main.py).

# --- 1. webapp bouwen ---
FROM node:22-slim AS web
WORKDIR /bron
COPY package.json package-lock.json ./
COPY apps/suite/package.json apps/suite/
COPY apps/sak-public/package.json apps/sak-public/
COPY packages/tokens/package.json packages/tokens/
RUN npm ci --no-audit --no-fund
COPY packages packages
COPY apps/suite apps/suite
COPY apps/sak-public apps/sak-public
# De tokens (packages/tokens/css) zijn gegenereerd en staan in git; docs/ gaat
# niet mee de container in, dus hier niet opnieuw genereren.
RUN npm run build -w @sak/suite && npm run build -w @sak/publiek

# --- 2. API ---
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 MALLOC_ARENA_MAX=2 STATIC_DIR=/app/web PUBLIEK_DIR=/app/publiek
WORKDIR /app
COPY services/api/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/api/sak_api sak_api
COPY services/api/klanten klanten
# De testset voor de stille test van de AI (ai_proef.TESTSET); de uitslagmap niet.
COPY services/api/ai/testset.json ai/testset.json
# Het camerakastje haalt zijn script bij SAK op (camera_kastje.script): zo draait op locatie altijd de versie van deze SAK.
COPY tools/camera-kastje/kastje.py kastje/kastje.py
COPY --from=web /bron/apps/suite/dist /app/web
COPY --from=web /bron/apps/sak-public/dist /app/publiek
RUN useradd --system --no-create-home sak
USER sak
# Render geeft de poort mee in $PORT.
CMD ["sh", "-c", "uvicorn sak_api.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
