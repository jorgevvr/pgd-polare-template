import { createDailyIssue } from './github-issues.js';
import { checkSkipToday, loadDotEnv, loadYaml } from './utils.js';

loadDotEnv();

async function main() {
  const config = loadYaml('config.yml');
  const skipCheck = await checkSkipToday(config.ausencias);
  if (skipCheck.skip) {
    console.log(`[CreateDailyIssue] Pulando criação da Issue hoje: ${skipCheck.reason}`);
    return;
  }
  await createDailyIssue(config.issues);
}

main().catch((err) => {
  console.error('[CreateDailyIssue] Erro:', err);
  process.exit(1);
});
