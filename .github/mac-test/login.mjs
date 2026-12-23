import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { _electron as electron } from 'playwright-core';

const temp = process.env.RUNNER_TEMP;
const profile = mkdtempSync(join(temp, 'pingpong-profile-'));
const executablePath = join(temp, 'PingPong.app/Contents/MacOS/PingPong');
const origin = 'https://www.pingpong.id.vn';
let stage = 'starting Electron';
process.on('uncaughtExceptionMonitor', (error) => {
  console.error(`::error::Failure while ${stage} (${error.name})`);
});

for (const attempt of [1, 2]) {
  stage = `launching PingPong (attempt ${attempt})`;
  const app = await electron.launch({
    executablePath,
    args: [`--user-data-dir=${profile}`],
    env: {
      HOME: process.env.HOME,
      PATH: process.env.PATH,
      TMPDIR: temp,
      LANG: 'en_US.UTF-8',
    },
    timeout: 30000,
  });
  try {
    stage = 'waiting for the first window';
    const page = await app.firstWindow({ timeout: 30000 });
    stage = 'loading the production login form';
    page.setDefaultTimeout(25000);
    const email = page.locator('input[name=email]');
    const password = page.locator('input[autocomplete=current-password]');
    await email.waitFor();
    await password.waitFor();
    stage = 'checking the origin, desktop bridge and native architecture';
    assert.equal(new URL(page.url()).origin, origin);
    assert.equal(
      await page.evaluate(() => window.pingpongDesktop?.platform),
      'darwin',
    );
    assert.equal(
      await page.evaluate(() => window.pingpongDesktop?.isDesktop),
      true,
    );
    const arch = await app.evaluate(() => process.arch);
    assert.equal(
      arch,
      process.env.EXPECTED_ARCH === 'x86_64' ? 'x64' : 'arm64',
    );
    const win = await app.browserWindow(page);
    stage = 'checking window visibility and capturing the login screen';
    assert.ok(await win.evaluate((w) => w.isVisible()));
    await page.screenshot({
      path: `login-${attempt}.png`,
      animations: 'disabled',
    });
    if (attempt === 1) {
      stage =
        'editing the email field and switching between login and registration';
      // Only interact with the public form. No credentials or form submissions.
      await email.fill('smoke@example.invalid');
      assert.equal(await email.inputValue(), 'smoke@example.invalid');
      await email.clear();
      await page.getByRole('button', { name: 'Đăng ký', exact: true }).click();
      await page.getByRole('heading', { name: 'Tạo tài khoản mới' }).waitFor();
      await page
        .getByRole('button', { name: 'Đăng nhập', exact: true })
        .click();
      await password.waitFor();
    }
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `\nLaunch ${attempt}: visible login screen, desktop bridge and native ${arch} verified.\n`,
    );
  } finally {
    await app.close();
  }
}
