import { env, loadEnvFile } from "node:process";
import { runBenchmark } from "../src/server/llm/benchmark";

async function main() {
  const flags = process.argv.slice(2);
  if (!flags.includes("--run") || flags.some(flag => flag !== "--run" && flag !== "--live")) {
    throw new Error("Usage: npm run benchmark -- --run [--live]");
  }
  try { loadEnvFile(".env.local"); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("Could not read .env.local.");
  }
  const report = await runBenchmark(env, flags.includes("--live"));
  console.log(JSON.stringify(report, null, 2));
  if (report.models.some(model => model.phases.some(phase => phase.successRate < 1))) process.exitCode = 1;
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "Benchmark failed.");
  process.exitCode = 1;
});
