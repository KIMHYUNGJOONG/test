# Pinned so rebuilds use the same Node and Debian base. To update, change the version and digest together.
FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f

# Retry downloads: a NAS on a slow or busy line often drops one of the large package downloads.
RUN printf 'Acquire::Retries "5";\nAcquire::http::Timeout "60";\n' > /etc/apt/apt.conf.d/80-retries \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
        chromium fonts-noto-cjk imagemagick tesseract-ocr tesseract-ocr-kor tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/*

# Use the container's isolation for headless PDF rendering and keep /dev/shm usage low.
RUN printf '%s\n' '#!/bin/sh' 'exec /usr/bin/chromium --no-sandbox --disable-dev-shm-usage "$@"' \
        > /usr/local/bin/ledger-pdf-chromium \
    && chmod 0755 /usr/local/bin/ledger-pdf-chromium

ENV OMP_THREAD_LIMIT=2 \
    LEDGER_PDF_BROWSER=/usr/local/bin/ledger-pdf-chromium
WORKDIR /app
COPY package.json server.mjs record-rules.mjs static-files.mjs accounts.mjs ledger.mjs contract.mjs export.mjs auction-import.mjs auction-tesseract.mjs print-pdf.mjs schema.sql /app/
COPY wwwroot /app/wwwroot
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
# Strip Windows line endings in case the file was edited or unzipped on Windows; /bin/sh cannot run CRLF scripts.
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh && chmod 0755 /usr/local/bin/docker-entrypoint.sh
EXPOSE 8788
# The entrypoint drops from root to the "node" user after preparing /data.
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "server.mjs"]
