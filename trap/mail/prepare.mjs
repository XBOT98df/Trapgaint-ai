import { randomBytes } from "node:crypto";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { $ } from "bun";

// Dedicated, disposable Linux VM only. BillionMail's control panel manages Docker.
const revision = "fc36c76c050c3775c5e899faf7403cf0262d2744";
const destination = join(process.env.HOME, "billionmail-test");
await mkdir(destination, { mode: 0o700 });
process.chdir(destination);
await $`git init --quiet`;
await $`git fetch --quiet --depth 1 https://github.com/Billionmail/BillionMail.git ${revision}`;
await $`git checkout --quiet --detach FETCH_HEAD`;
if ((await $`git rev-parse HEAD`.text()).trim() !== revision) throw new Error("Unexpected revision");

const values = {
  ADMIN_USERNAME: "trap" + randomBytes(4).toString("hex"),
  ADMIN_PASSWORD: randomBytes(16).toString("hex"),
  SafePath: randomBytes(10).toString("hex"),
  BILLIONMAIL_HOSTNAME: "mail.trapgaint.bond",
  DBPASS: randomBytes(16).toString("hex"),
  REDISPASS: randomBytes(16).toString("hex"),
  AAPANEL_SSO_SECRET: "",
  IPV4_NETWORK: "172.28.71",
  FAIL2BAN_INIT: "n",
  RETENTION_DAYS: "1",
};
const defaults = await Bun.file("env_init").text();
const env = Object.entries(values).reduce((text, [key, value]) => {
  const line = new RegExp("^" + key + "=.*$", "m");
  if (!line.test(text)) throw new Error("Missing setting " + key);
  return text.replace(line, key + "=" + value);
}, defaults);
await Bun.write(".env", env, { mode: 0o600 });
await $`openssl req -x509 -newkey rsa:2048 -nodes -keyout ssl-self-signed/key.pem -out ssl-self-signed/cert.pem -sha256 -days 30 -subj /CN=mail.trapgaint.bond -addext subjectAltName=DNS:mail.trapgaint.bond,IP:127.0.0.1`.quiet();
await $`chmod 600 ssl-self-signed/key.pem`;
await mkdir("ssl");
for (const name of ["cert.pem", "key.pem", "dh.pem"]) await copyFile("ssl-self-signed/" + name, "ssl/" + name);

// Isolate the entire mail network. Even a misconfigured relay must stay inside this test VM.
const file = "docker-compose.yml";
const compose = Bun.YAML.parse(await Bun.file(file).text());
compose.name = "trapgaint-mail-test";
compose.networks["billionmail-network"].internal = true;
for (const service of Object.values(compose.services)) delete service.ports;
compose.services["core-billionmail"].ports = ["127.0.0.1:8443:443"];
compose.services.mailpit = {
  image: "axllent/mailpit@sha256:df6c2541907e1be6fac21f509927cf6ed771617a1f4b361ef66d97bd05593d2d",
  networks: ["billionmail-network"],
  ports: ["127.0.0.1:8025:8025"],
  environment: { MP_MAX_MESSAGES: "20", MP_MAX_AGE: "1h" },
  restart: "unless-stopped",
};
const config = "conf/postfix/main.cf";
const postfix = await Bun.file(config).text();
if (!/^relayhost = *$/m.test(postfix)) throw new Error("Unexpected Postfix config");
await Bun.write(config, postfix.replace(/^relayhost = *$/m, "relayhost = [mailpit]:1025"));
await Bun.write(file, JSON.stringify(compose, null, 2) + "\n");
await $`docker compose config --quiet`;
console.log("Test stack prepared in " + destination);
