// This parent page drives the real component in a same-origin frame. Only the
// frame's connection is interrupted. The parent can still read the committed state.
const frame = document.querySelector('iframe');
const doc = () => frame.contentDocument;
const el = selector => doc().querySelector(selector);
const all = selector => Array.from(doc().querySelectorAll(selector));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const passed = [], failures = [];
function expect(condition, message) {
  if (!condition) throw Error(message);
}
async function until(condition, message) {
  const end = performance.now() + 6000;
  while (!condition()) {
    if (performance.now() >= end) throw Error(message + ' — ' + doc().body.innerText.slice(-350));
    await pause(20);
  }
}
async function check(name, run) {
  try {
    await run();
    passed.push('PASS ' + name);
  } catch (error) {
    failures.push('FAIL ' + name + ' — ' + error.message);
  }
}
async function load() {
  const ready = new Promise(resolve => frame.onload = resolve);
  frame.src = '/table';
  await ready;
}
const loaded = () => el('.chip-config-panel fieldset')?.disabled === false;
function click(text) {
  const button = all('button:enabled').find(b => b.innerText.includes(text));
  expect(button, 'Missing button ' + text);
  button.click();
}
function edit(field, value) {
  // Native setter bypasses React's tracker, as a real keyboard edit does.
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value);
  field.dispatchEvent(new Event(field.tagName === 'INPUT' ? 'input' : 'change', { bubbles: true }));
}
const endpoint = '/api/chip-calculator';
const read = async (url = endpoint) => (await fetch(url)).json();
const put = (payload, url = endpoint) => fetch(url, { method: 'PUT', body: JSON.stringify(payload) });
const colorsURL = endpoint + '?case=2';
async function colors() {
  await load();
  await until(loaded, 'Load numbered case');
  el('.chip-case-selector button:nth-child(2)').click();
  await until(() => loaded() && el('.chip-values-editor'), 'Load colors');
}
const stock = () => all('.chip-bank tbody tr').map(row => Number(row.lastElementChild.textContent)).join();

await check('P2-06 complete select labels', async () => {
  await load();
  await until(loaded, 'Load numbered case');
  edit(el('.chip-form-grid select'), '10');
  el('.chip-config-panel summary').click();
  await doc().fonts.ready;
  const clipped = [];
  for (const width of [320, 360, 390, 430, 768, 1024, 1280, 1366, 1440]) {
    frame.width = width;
    frame.height = 950;
    await pause(50);
    expect(doc().documentElement.scrollWidth <= width, 'Page overflow at ' + width);
    const context = doc().createElement('canvas').getContext('2d');
    const selects = all('.chip-form-grid select');
    expect(selects.length >= 4, 'Missing advanced fields');
    for (const node of selects) {
      const style = getComputedStyle(node);
      context.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
      const room = node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const text = node.selectedOptions[0].textContent;
      const need = context.measureText(text).width;
      if (need > room + 1) clipped.push(`${width} ${text} (${need.toFixed(1)} > ${room} px)`);
    }
  }
  expect(!clipped.length, clipped.join(', '));
});

await check('P2-05 automatic preferences survive an incomplete manual draft', async () => {
  const initial = await read(colorsURL);
  Object.assign(initial.state.config, { buyIn: 20000, bb: 100, inventory: [80, 80, 80, 80, 80] });
  expect((await put(initial, colorsURL)).ok, 'Seed colors');
  await colors();
  edit(el('.chip-values-editor input'), '100');
  await pause(30);
  edit(el('.chip-values-editor input'), '');
  click('Valores automáticos');
  el('.chip-config-panel .primary').click();
  await until(() => el('.chip-bank-metrics'), 'Calculate with hidden draft');
  click('Guardar configuración');
  await until(() => el('.chip-error') || el('.chip-notice')?.innerText.includes('guardados'), 'Save preferences');
  expect(!el('.chip-error'), el('.chip-error')?.innerText);
  const saved = (await read(colorsURL)).state.config;
  expect(saved.autoValues && saved.chipValues[0] === 100, 'Save automatic mode and last valid custom values');
  await colors();
  expect(el('.chip-values-editor button[aria-pressed=true]').innerText.includes('Valores automáticos'), 'Restore mode');
  click('Ver o editar');
  await until(() => el('.chip-values-editor input')?.value === '100', 'Restore custom values');
});

await check('Immediate SB exchanges differ from delivery capacity', async () => {
  await colors();
  click('Valores automáticos');
  el('.chip-config-panel .primary').click();
  for (const [name, immediate, delivery] of [['Recomendada', 30, 40], ['Mayor autonomía', 24, 34]]) {
    await until(() => el('.chip-alternatives'), 'Calculate both options');
    click(name);
    await until(() => el('.chip-bank-metrics')?.innerText.includes(immediate + ' canjes inmediatos'), name);
    const details = el('.chip-analysis');
    details.open = true;
    expect(details.innerText.includes(delivery + ' veces la SB'), name + ' delivery');
    expect(details.innerText.includes('2 × Verde') && details.innerText.includes('10 × Roja'), 'Restocking plan');
  }
});

async function seedColors(values, stack) {
  const snapshot = await read(colorsURL);
  const config = { ...snapshot.state.config, automatic: false, autoValues: false, players: 2, ...values };
  snapshot.state.session = { config, stacks: [stack, stack], changes: [] };
  expect((await put({ ...snapshot, replaceSession: true }, colorsURL)).ok, 'Seed color bank');
  await colors();
  await until(() => el('.chip-bank-metrics'), 'Confirmed color bank');
}
await check('P1-01 the only split with SB and change is selectable', async () => {
  await seedColors({
    buyIn: 33000, small: 3300, big: 6600, chipValues: [100,400,700,1000,6600], inventory: [1,4,8,5,10],
  }, [0,0,0,0,5]);
  edit(el('.chip-exchange-fields select'), '4');
  const options = () => all('.chip-exchange-fields select')[1];
  await until(options, 'Show split options');
  const witness = Array.from(options().options).find(o => o.text.includes('SB ·'));
  expect(witness, 'Missing 3300 + 3300 split');
  edit(options(), witness.value);
  await until(() => el('.chip-change-preview')?.innerText.includes('Vuelto'), 'Pot and change preview');
  click('Registrar cambio');
  await until(() => el('dialog[open]'), 'Confirmation');
  el('dialog .confirm-actions button:last-child').click();
  await until(() => stock() === '0,0,1,5,1', 'Receive black and hand over [1,4,7,0,0]');
});

await check('P1-02 exchange a composite BB, reload, then undo it atomically', async () => {
  await seedColors({
    buyIn: 2000, small: 100, big: 400, chipValues: [100,200,300,500,600], inventory: [1,20,1,0,0],
  }, [0,10,0,0,0]);
  click('Cambiar BB para la SB');
  await until(() => el('dialog[open]'), 'Confirmation');
  el('dialog .confirm-actions button:last-child').click();
  await until(() => stock() === '0,2,0,0,0', 'Two red chips received');
  const { changes } = (await read(colorsURL)).state.session;
  expect(changes.length === 1 && changes[0].received.join() === '0,2,0,0,0', 'Atomic history');
  expect(changes[0].given.join() === '1,0,1,0,0' && changes[0].pot.join() === '1,0,0,0,0', 'Pot and change');
  await colors();
  await until(() => stock() === '0,2,0,0,0', 'Restore composite movement');
  click('Deshacer último');
  await until(() => stock() === '1,0,1,0,0', 'Restore opening stock');
  expect((await read(colorsURL)).state.session.changes.length === 0, 'Remove the whole exchange');
});

async function bank(changes) {
  await until(() => {
    return loaded() && el('.chip-bank-metrics') && stock() === [100-5*changes, 50+changes, 80, 60, 25, 25].join();
  }, 'Confirmed stock after ' + changes + ' changes');
  expect((await read()).state.session.changes.length === changes, 'Server history differs');
}
async function register() {
  const select = el('.chip-exchange-fields select');
  edit(select, Array.from(select.options).find(o => o.text.includes('Roja')).value);
  await until(() => el('.chip-change-preview button:enabled'), 'Preview red change');
  click('Registrar cambio');
  await until(() => el('dialog[open]'), 'Confirmation');
  const accept = el('dialog .confirm-actions button:last-child');
  accept.click();
  accept.click();
}
async function seedBank() {
  const snapshot = await read();
  const config = { ...snapshot.state.config, players: 10, pointValue: 1000 };
  snapshot.state.session = { config, stacks: Array(10).fill([0,10,2,4,0,0]), changes: [] };
  expect((await put({ ...snapshot, replaceSession: true })).ok, 'Seed numbered bank');
  await load();
  await bank(0);
}

await check('P1 lost response, duplicate delivery, pending reload, undo', async () => {
  await seedBank();
  const requests = [];
  const client = frame.contentWindow;
  client.fetch = async (url, options) => {
    if (options.method !== 'PUT') return fetch(url, options);
    requests.push(JSON.parse(options.body));
    if (requests.length === 1) await fetch(url, options);
    throw TypeError('Disconnected');
  };
  await register();
  await until(() => doc().body.innerText.includes('Banco pendiente de verificación'), 'Uncertain bank');
  expect(!el('.chip-bank') && !el('.chip-change-preview'), 'Do not expose stale stock or allow changes');
  expect(!all('button:enabled').some(b => /Cerrar banco|Deshacer último|Copiar reparto/.test(b.innerText)), 'Unsafe actions');
  expect(requests[0].operationId, 'Missing operation ID');
  expect((await read()).state.session.changes.length === 1, 'Double click');
  await load();
  await bank(1);
  expect((await put(requests[0])).ok, 'Idempotent replay');
  await bank(1);
  click('Deshacer último');
  await bank(0);
});

await check('P1 automatic retry after temporary disconnection', async () => {
  await seedBank();
  const ids = [];
  frame.contentWindow.fetch = async (url, options) => {
    if (options.method === 'PUT') {
      ids.push(JSON.parse(options.body).operationId);
      if (ids.length === 1) throw TypeError('Offline');
    }
    return fetch(url, options);
  };
  await register();
  await bank(1);
  expect(ids.length === 2 && ids[0] && ids[0] === ids[1], 'Retry must reuse ID: ' + ids);
});

await check('P1 lost response reconciles without a page refresh', async () => {
  await seedBank();
  const ids = [];
  frame.contentWindow.fetch = async (url, options) => {
    const reply = await fetch(url, options);
    if (options.method === 'PUT') {
      ids.push(JSON.parse(options.body).operationId);
      if (ids.length === 1) throw TypeError('Response lost after commit');
    }
    return reply;
  };
  await register();
  await bank(1);
  expect(ids.length === 2 && ids[0] && ids[0] === ids[1], 'Replayed the same write');
  click('Deshacer último');
  await bank(0);
});

await check('P1 two devices cannot silently overwrite each other', async () => {
  await seedBank();
  const second = await read();
  second.state.session.changes.push({ denomination: 1, given: [5,0,0,0,0,0] });
  expect((await put(second)).ok, 'Second device');
  let status;
  frame.contentWindow.fetch = async (url, options) => {
    const reply = await fetch(url, options);
    if (options.method === 'PUT') status = reply.status;
    return reply;
  };
  await register();
  await bank(1);
  expect(status === 409, 'Expected stale revision rejection');
});

await check('P1 a late read cannot roll back a fresher snapshot', async () => {
  await seedBank();
  const client = frame.contentWindow;
  let oldest;
  const blocked = Promise.withResolvers();
  client.fetch = async (url, options) => {
    // Simulate a transport that still resolves a request after cancellation.
    if (oldest || options.method === 'PUT') return fetch(url, options);
    oldest = await fetch(url);
    await blocked.promise;
    return oldest;
  };
  client.dispatchEvent(new Event('focus'));
  await until(() => oldest, 'First response queued');
  const second = await read();
  second.state.session.changes.push({ denomination: 1, given: [5,0,0,0,0,0] });
  expect((await put(second)).ok, 'Second device');
  client.dispatchEvent(new Event('online'));
  await bank(1);
  blocked.resolve();
  await pause(100);
  await bank(1);
});
await fetch('/result', { method: 'POST', body: JSON.stringify({ passed, failures }) });
