# CanaryDiff sandbox image (Day 4, AP). Built and used ONLY in GitHub Actions, never on a team laptop.
#   docker build -t canarydiff-sandbox:local -f docker/Dockerfile .
# It holds the tool (runner, recorder, sink, canary generator): src/runner/sandbox.js is the entry point.
# The package under test is NOT in the image: it is mounted into a fresh container per run (src/runner/docker.js).
# No secrets, credentials, tokens or SSH keys are copied in: .dockerignore admits only bin/, src/ and package files.

FROM node:22-bookworm-slim

# Marker checked by src/runner/safety.js (assertInsideSandbox): real packages may only run where this is set,
# together with a non-root user and no network interface except loopback.
ENV CANARYDIFF_SANDBOX=1

# npm 11 (the major version on the team laptops). Node 22's bundled npm 10 cannot install a nested
# "file:" dependency with --install-links (fixture T5, helper-utils: ENOENT in phase A). See DECISIONS.md D4a.
RUN npm install -g npm@11 --ignore-scripts --no-audit --no-fund && npm cache clean --force

WORKDIR /opt/canarydiff
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY bin ./bin
COPY src ./src

# The tool's files belong to root and are read-only for the "node" user that runs the package code.
# "node" (uid 1000) is the non-root user of the official image.
USER node

ENTRYPOINT ["node", "/opt/canarydiff/src/runner/sandbox.js"]
