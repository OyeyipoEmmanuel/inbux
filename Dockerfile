FROM rust:1-slim-trixie AS build
WORKDIR /inbux
COPY Cargo.toml Cargo.lock ./
COPY contracts contracts
COPY prover prover
RUN cargo build --release --locked -p inbux-prover

FROM node:26-trixie-slim
WORKDIR /inbux
COPY package.json start.ts ./
COPY app app
COPY deployments deployments
COPY contracts/inbux.wasm contracts/
RUN npm --prefix app ci --omit=dev --no-audit --no-fund
COPY --from=build /inbux/target/release/inbux-prover target/release/
ENV HOST=0.0.0.0
EXPOSE 4321
CMD ["node", "start.ts"]
