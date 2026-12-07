import { hashPassword } from "../src/server/admin/auth";

async function main() {
  const chunks: Uint8Array[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const password = Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
  console.log(await hashPassword(password));
}
main().catch(() => { console.error("Use a password of at least 16 characters and no more than 512 bytes."); process.exitCode = 1; });
