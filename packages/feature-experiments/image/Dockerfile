# The image every experiment runs in. It holds only uv and a few system libraries: each experiment's
# Python and packages are installed by uv into a Docker volume of their own, so this image rarely
# changes. Base images are pinned by digest, so a build gives the same image every time.
#
# Published by .github/workflows/experiment-image.yml as
# ghcr.io/logizel/libreresearcher-experiment:<VERSION>. Change VERSION in this folder with every
# change to this file. When the app cannot pull the image, it builds this same file on the
# researcher's computer.
FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0

# ca-certificates: TLS for prepare.py downloads. libgomp1: OpenMP, used by numpy, scikit-learn
# and others.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates libgomp1 \
  && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:0.13.12@sha256:9a080616fc96583cc7014041433121eec66b0e00d255a25b4d9ba81397716fbb /uv /uvx /usr/local/bin/

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    UV_NO_PROGRESS=1 \
    UV_LINK_MODE=copy \
    HOME=/tmp

LABEL org.opencontainers.image.source="https://github.com/logizel/LibreResearcher" \
      org.opencontainers.image.description="LibreResearcher experiment sandbox"

WORKDIR /tmp
