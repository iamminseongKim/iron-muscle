import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

const chrome = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const browser = await puppeteer.launch({ executablePath: chrome, headless: 'new', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:3000');
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('iron_language', 'ko');
    localStorage.setItem('iron_adaptive_settings_v1', JSON.stringify({ feedback: true, suggestions: false, sound: false, vibration: false }));
    const set = (id, setNumber) => ({ id, setNumber, weight: 30, reps: 10, plannedWeight: 30, plannedReps: 10, plannedTempo: { eccentric: 3, pause: 1, concentric: 1 }, targetRpe: 8, rpe: null, provenance: 'recorded', plannedSetType: 'WORKING', setType: 'WORKING', completed: false });
    localStorage.setItem('iron_active_session_v1', JSON.stringify({ id: 'survey-tempo', title: 'Prescription survey', date: '2026-11-05', startTime: new Date().toISOString(), durationSeconds: 0, completed: false, exercises: [{ id: 'survey-bench', exerciseId: 'bench-press', equipmentType: 'barbell', sets: [{ ...set('default', 1), setType: 'WARMUP', startedAt: new Date().toISOString() }, { ...set('changed', 2), painFeedback: { location: 'Old shoulder note', intensity: 2 }, assistedReps: 1 }, { ...set('bounds', 3), plannedTempo: { eccentric: 30, pause: 0, concentric: 0 } }] }] }));
  });
  await page.reload({ waitUntil: 'networkidle0' });
  const active = () => page.evaluate(() => JSON.parse(localStorage.getItem('iron_active_session_v1')));
  const click = async text => {
    assert.ok(await page.evaluate(text => {
      const button = [...document.querySelectorAll('button')].find(node => node.getClientRects().length && node.textContent.trim() === text);
      button?.click();
      return !!button;
    }, text), text);
  };
  const values = () => page.$$eval('[data-feedback-tempo] [data-tempo-phase]', nodes => nodes.map(node => Number.parseFloat(node.textContent)));
  await page.click('[data-workout-set="default"] button[aria-label="1세트 완료"]');
  await page.waitForSelector('[role="dialog"][aria-label="세트 피드백"]');
  assert.deepEqual(await values(), [3, 1, 1]);
  assert.equal(await page.$eval('[data-feedback-tempo]', node => node.open), false);
  assert.equal(await page.$eval('[data-feedback-tempo-summary]', node => node.textContent), '3–1–1초');
  assert.equal(await page.$('[data-feedback-tempo] input'), null);
  assert.ok(await page.$('input[type=range][aria-label="실제 RPE"]'));
  assert.ok(await page.$('textarea[aria-label="세트 메모"]'));
  const colors = await page.$$eval('[data-feedback-targets] p', nodes => nodes.map(node => getComputedStyle(node).color));
  assert.notEqual(colors[0], colors[1]);
  assert.equal((await active()).exercises[0].sets[0].tempo, undefined, 'opening survey does not invent a measurement');
  await click('저장하고 완료');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('iron_active_session_v1')).exercises[0].sets[0].completed);
  let first = (await active()).exercises[0].sets[0];
  assert.deepEqual(first.tempo, { eccentric: 3, pause: 1, concentric: 1 });
  assert.deepEqual(first.plannedTempo, first.tempo);
  assert.equal(first.tempoSource, 'prescribed');
  assert.equal(first.rpe, null);
  await page.reload({ waitUntil: 'networkidle0' });
  first = (await active()).exercises[0].sets[0];
  assert.equal(first.tempoSource, 'prescribed');
  await page.evaluate(() => [...document.querySelectorAll('button')].find(node => node.textContent.startsWith('휴식 타이머 닫기'))?.click());
  await page.click('[data-workout-set="changed"] button[aria-label="2세트 시작"]');
  await page.waitForFunction(() => !!JSON.parse(localStorage.getItem('iron_active_session_v1')).exercises[0].sets[1].startedAt);
  await page.focus('[data-workout-set="changed"] button[aria-label="2세트 완료"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-feedback-tempo] > summary', { visible: true });
  await page.click('[data-feedback-tempo] > summary');
  assert.deepEqual(await values(), [3, 1, 1]);
  await page.click('[data-feedback-tempo] button[aria-label="이완 0.5초 늘리기"]');
  await page.click('[data-feedback-tempo] button[aria-label="이완 0.5초 늘리기"]');
  assert.deepEqual(await values(), [4, 1, 1]);
  const positions = await page.evaluate(() => {
    const last = label => [...document.querySelectorAll(`.set-feedback-sheet [role="group"][aria-label="${label}"] button`)].at(-1);
    return ['실패 유형', '자극 만족도'].map(label => {
      const button = last(label);
      return { text: button.textContent.trim(), right: button.getBoundingClientRect().right };
    });
  });
  assert.deepEqual(positions.map(position => position.text), ['실패 없음', '5']);
  assert.equal(positions[0].right, positions[1].right);
  await click('실패 없음');
  await page.click('.set-feedback-sheet [aria-label="자극 만족도"] button:last-child');
  await page.type('textarea[aria-label="세트 메모"]', 'Shoulder felt comfortable today.');
  await click('저장하고 완료');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('iron_active_session_v1')).exercises[0].sets[1].completed);
  const second = (await active()).exercises[0].sets[1];
  assert.equal(second.tempoSource, 'recorded');
  assert.deepEqual(second.tempo, { eccentric: 4, pause: 1, concentric: 1 });
  assert.deepEqual(second.plannedTempo, { eccentric: 3, pause: 1, concentric: 1 });
  assert.equal(second.rpe, null);
  assert.equal(second.failureType, 'NONE');
  assert.equal(second.stimulusFeedback, 5);
  assert.deepEqual(second.painFeedback, { location: 'Old shoulder note', intensity: 2 });
  assert.equal(second.assistedReps, 1);
  assert.equal(second.comment, 'Shoulder felt comfortable today.');
  await page.reload({ waitUntil: 'networkidle0' });
  const restored = await active();
  assert.equal(restored.exercises[0].sets[0].tempoSource, 'prescribed');
  assert.equal(restored.exercises[0].sets[1].tempoSource, 'recorded');
  await page.evaluate(() => [...document.querySelectorAll('button')].find(node => node.textContent.startsWith('휴식 타이머 닫기'))?.click());
  const editSecond = await page.$('[data-workout-set="changed"]');
  await editSecond.evaluate(node => [...node.querySelectorAll('button')].find(button => button.textContent.trim() === '기록 수정').click());
  await page.waitForSelector('[data-feedback-tempo] > summary', { visible: true });
  await page.click('[data-feedback-tempo] > summary');
  assert.deepEqual(await values(), [4, 1, 1]);
  await click('목표 템포로 복원');
  assert.deepEqual(await values(), [3, 1, 1]);
  await click('저장');
  const resetCompleted = (await active()).exercises[0].sets[1];
  assert.deepEqual(resetCompleted.tempo, resetCompleted.plannedTempo);
  assert.equal(resetCompleted.tempoSource, 'prescribed');
  assert.equal(resetCompleted.comment, 'Shoulder felt comfortable today.');
  await page.click('[data-workout-set="bounds"] button[aria-label="3세트 시작"]');
  await page.waitForFunction(() => !!JSON.parse(localStorage.getItem('iron_active_session_v1')).exercises[0].sets[2].startedAt);
  await page.focus('[data-workout-set="bounds"] button[aria-label="3세트 완료"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-feedback-tempo] > summary', { visible: true });
  await page.click('[data-feedback-tempo] > summary');
  assert.deepEqual(await values(), [30, 0, 0]);
  assert.ok(await page.$eval('button[aria-label="이완 0.5초 늘리기"]', node => node.disabled));
  assert.ok(await page.$eval('button[aria-label="정지 0.5초 줄이기"]', node => node.disabled));
  await page.click('button[aria-label="이완 0.5초 줄이기"]');
  assert.deepEqual(await values(), [29.5, 0, 0]);
  await click('목표 템포로 복원');
  assert.deepEqual(await values(), [30, 0, 0]);
  assert.equal((await active()).exercises[0].sets[2].tempoSource, undefined);
  await page.setViewport({ width: 320, height: 640, isMobile: true, hasTouch: true });
  assert.ok(await page.$eval('[role="dialog"][aria-label="세트 피드백"]', node => node.scrollWidth <= node.clientWidth));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.setViewport({ width: 320, height: 440, isMobile: true, hasTouch: true });
  await page.waitForFunction(() => Math.abs(
    parseFloat(document.documentElement.style.getPropertyValue('--input-viewport-height')) - innerHeight
  ) < 1);
  const scrollLayout = await page.$eval('.set-feedback-sheet', sheet => {
    const [header, body, footer] = sheet.children;
    const before = [header, footer].map(node => node.getBoundingClientRect().top);
    body.scrollTop = body.scrollHeight;
    const after = [header, footer].map(node => node.getBoundingClientRect().top);
    return { before, after, scroll: body.scrollTop, footerBottom: footer.getBoundingClientRect().bottom, viewportHeight: innerHeight };
  });
  assert.ok(scrollLayout.scroll > 0);
  assert.deepEqual(scrollLayout.before, scrollLayout.after);
  assert.ok(scrollLayout.footerBottom <= scrollLayout.viewportHeight + 1, JSON.stringify(scrollLayout));

  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.evaluate(() => {
    const session = JSON.parse(localStorage.getItem('iron_active_session_v1'));
    session.exercises[0].sets = [
      { id: 'manual-first', setNumber: 1, weight: 55, reps: 10, startedAt: new Date().toISOString(), completed: false },
      { id: 'manual-second', setNumber: 2, weight: 55, reps: 10, completed: false },
    ];
    localStorage.setItem('iron_active_session_v1', JSON.stringify(session));
  });
  await page.reload({ waitUntil: 'networkidle0' });
  await page.click('[data-workout-set="manual-first"] button[aria-label="1세트 완료"]');
  await page.waitForSelector('[data-feedback-tempo] > summary', { visible: true, timeout: 3000 });
  assert.equal(await page.$eval('[data-feedback-tempo-summary]', node => node.textContent), '미기록');
  await page.click('[data-feedback-tempo] > summary');
  await click('3-1-1');
  await page.click('[data-feedback-tempo] button[aria-label="수축 0.5초 늘리기"]');
  await click('저장하고 완료');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('iron_active_session_v1')).exercises[0].sets[0].completed);
  await page.reload({ waitUntil: 'networkidle0' });
  const manual = (await active()).exercises[0].sets[0];
  assert.deepEqual(manual.tempo, { eccentric: 3, pause: 1, concentric: 1.5 });
  assert.equal(manual.tempoSource, 'recorded');
  assert.equal(manual.plannedTempo, undefined);

  await page.evaluate(() => [...document.querySelectorAll('button')].find(node => node.textContent.startsWith('휴식 타이머 닫기'))?.click());
  await page.$eval('[data-workout-set="manual-first"]', node => [...node.querySelectorAll('button')].find(button => button.textContent.trim() === '기록 수정').click());
  await page.waitForSelector('[data-feedback-tempo] > summary', { visible: true });
  await page.click('[data-feedback-tempo] > summary');
  assert.deepEqual(await values(), [3, 1, 1.5]);
  await click('템포 지우기');
  assert.equal(await page.$eval('[data-feedback-tempo-summary]', node => node.textContent), '미기록');
  await click('저장');
  const cleared = (await active()).exercises[0].sets[0];
  assert.equal(cleared.tempo, undefined);
  assert.equal(cleared.tempoSource, undefined);

  await page.click('[data-workout-set="manual-second"] button[aria-label="2세트 시작"]');
  await page.waitForFunction(() => !!JSON.parse(localStorage.getItem('iron_active_session_v1')).exercises[0].sets[1].startedAt);
  await page.click('[data-workout-set="manual-second"] button[aria-label="2세트 완료"]');
  await page.click('[data-feedback-tempo] > summary');
  assert.equal(await page.$eval('[data-feedback-tempo-summary]', node => node.textContent), '미기록');
  await click('저장하고 완료');
  const untouched = (await active()).exercises[0].sets[1];
  assert.equal(untouched.tempo, undefined);
  assert.equal(untouched.tempoSource, undefined);

  assert.deepEqual(errors, []);
  console.log('PASS actual mobile survey default prescribed tempo, explicit performed correction, original plan preservation, missing actual RPE, reload persistence mobile width, and independent manual tempo entry and clearing.');
} finally {
  await browser.close();
}
