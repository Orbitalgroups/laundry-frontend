const nav = document.querySelector('#nav');
const header = document.querySelector('#header');
const content = document.querySelector('#content');
const feedback = document.querySelector('#feedback');
const prompt = document.querySelector('#prompt');
const promptForm = document.querySelector('#prompt-form');
const entry = document.querySelector('#entry');
const entryForm = document.querySelector('#entry-form');
const entryFeedback = document.querySelector('#entry-feedback');
const entryLinks = document.querySelector('#entry-links');
const workspace = document.querySelector('#workspace');
const adminRoute = /^\/admin\/?$/.test(location.pathname);
entry.classList.toggle('entry-office', adminRoute);
if (adminRoute) {
  const brand = document.querySelector('#office-brand-template').content;
  entry.querySelector('.entry-brand').replaceWith(brand.cloneNode(true));
  document.querySelector('#office-brand').append(brand.cloneNode(true));
  document.title = 'Laundora · Back Office';
}
const registrationPath = '/business/register';
const atRegistration = () => location.pathname.replace(/\/$/, '') === registrationPath;
const sessionKey = adminRoute ? 'orbitals.admin-session' : 'orbitals.partner-session';
const signOut = document.querySelector('#sign-out');
const sections = {
  business: ['Dashboard', 'Orders', 'Storefront', 'Catalog', 'Earnings', 'Team', 'Settings'],
  staff: ['Orders'],
  admin: ['Overview', 'Live journey', 'Orders', 'Dispatch', 'Support', 'Partners', 'Accounts', 'Finance', 'Audit', 'Settings', 'Rider performance', 'Laundry performance', 'Design system']
};
let token;
let state;
let tab = 'Orders';
let orderSearch = '';
let selectedOrder;
let journeyOrder;
const officeSelections = new Map();
const officeFilters = new Map();
let orderFilter = 'All';
let activeActions = 0;
let analyticsDays = 7;
let customAnalytics;
let revision = 0;

function element(tag, text, classes) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (classes) node.className = classes;
  return node;
}
function button(text, handler, secondary = false) {
  const node = element('button', text, secondary ? 'secondary' : '');
  node.type = 'button';
  node.addEventListener('click', handler);
  return node;
}
const money = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: state.currency }).format(cents / 100);
const date = value => new Date(value).toLocaleString();
function message(text, error = false) {
  feedback.hidden = !text;
  feedback.textContent = text;
  feedback.toggleAttribute('data-error', error);
}
async function api(path, body, key = token) {
  const response = await fetch('/api/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(key ? { Authorization: 'Bearer ' + key } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const result = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    const error = new Error(result.error || 'Request failed');
    error.status = response.status;
    throw error;
  }
  return result;
}
function openWorkspace(key, data) {
  if (!Object.hasOwn(sections, data.profile.role)) {
    throw new Error('Use the mobile app for customer and rider accounts.');
  }
  if (adminRoute && data.profile.role !== 'admin') throw new Error('Use a platform staff account to sign in here.');
  if (atRegistration()) history.replaceState(null, '', '/business');
  officeSelections.clear();
  officeFilters.clear();
  token = key;
  state = data;
  sessionStorage.setItem(sessionKey, key);
  tab = sections[state.profile.role][0];
  const requested = new URLSearchParams(location.search).get('order');
  const linkedOrder = state.orders.find(order => order.id === requested);
  journeyOrder = linkedOrder?.id;
  orderSearch = linkedOrder?.number || '';
  selectedOrder = linkedOrder?.id;
  if (linkedOrder) {
    tab = 'Orders';
    officeSelections.set('Orders', linkedOrder.id);
  }
  orderFilter = 'All';
  customAnalytics = undefined;
  analyticsDays = 7;
  entry.hidden = true;
  workspace.hidden = false;
  message('');
  render();
  header.querySelector('h1').setAttribute('tabindex', '-1');
  header.querySelector('h1').focus();
}

function clearWorkspace() {
  revision++;
  token = undefined;
  state = undefined;
  sessionStorage.removeItem(sessionKey);
  workspace.hidden = true;
  document.body.classList.remove('laundry-console', 'office-console');
  entry.hidden = false;
}

function workspaceError(error) {
  if (error.status === 401) {
    clearWorkspace();
    renderEntry();
    showEntryError('Your session expired. Sign in again.');
  } else {
    message(error.message, true);
  }
}

async function refresh() {
  if (!token) return;
  const current = revision;
  try {
    const next = await api('workspace');
    if (customAnalytics && tab === 'Dashboard') {
      const selected = customAnalytics;
      const data = await api(analyticsPath(selected.from, selected.to));
      if (current === revision && customAnalytics === selected) customAnalytics = { ...selected, data };
    }
    if (current !== revision) return;
    state = next;
    message('');
    render();
  } catch (error) {
    if (current === revision) workspaceError(error);
  }
}
async function apply(action, data = {}) {
  if (!token) return;
  const current = ++revision;
  activeActions++;
  try {
    const next = await api('actions', { action, ...data });
    if (current !== revision) return;
    state = next;
    message('Saved.');
    render();
  } catch (error) {
    if (current === revision) workspaceError(error);
  } finally {
    activeActions--;
  }
}
function field(name, text, type = 'text', value = '') {
  const label = element('label', text, 'field');
  const input = element('input');
  Object.assign(input, { name, type, value, required: true });
  if (type === 'password') input.minLength = 12;
  if (type === 'number') Object.assign(input, { step: '1', min: '0' });
  label.append(input);
  return label;
}
function ask(title, fields, callback) {
  document.querySelector('#prompt-title').textContent = title;
  document.querySelector('#prompt-fields').replaceChildren(...fields.map(args => {
    const label = field(...args);
    if (args[0] === 'intakeNote') label.querySelector('input').required = false;
    return label;
  }));
  promptForm.onsubmit = event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(promptForm));
    prompt.close();
    callback(values);
  };
  prompt.showModal();
}
document.querySelector('#dismiss').onclick = () => prompt.close();
function card(title, body, classes = 'card') {
  const box = element('section', null, classes);
  box.append(element('h3', title), ...body);
  return box;
}
function metric(title, value) {
  const box = element('div', null, 'card metric');
  box.append(element('span', title, 'muted'), element('strong', value));
  return box;
}
function list(values) {
  const ul = element('ul');
  for (const value of values) ul.append(element('li', value));
  return ul;
}
async function downloadDocument(order, kind) {
  try {
    const response = await fetch('/api/v1/orders/' + encodeURIComponent(order.id) + '/documents/' + kind, {
      headers: { Authorization: 'Bearer ' + token }
    });
    if (!response.ok) {
      const result = await response.json();
      throw new Error(result.error || 'Document unavailable');
    }
    const url = URL.createObjectURL(await response.blob());
    const link = element('a');
    link.href = url;
    link.download = order.number + '-' + kind + '.pdf';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    message(error.message, true);
  }
}
async function viewEvidence(order, phase) {
  try {
    const response = await fetch('/api/v1/orders/' + encodeURIComponent(order.id) + '/evidence/' + phase,
      { headers: { Authorization: 'Bearer ' + token } });
    if (!response.ok) throw new Error('Photo could not be loaded.');
    const url = URL.createObjectURL(await response.blob());
    const dialog = element('dialog', null, 'evidence-dialog');
    const photo = element('img');
    Object.assign(photo, { src: url, alt: phase + ' garment photo' });
    dialog.append(photo, button('Close', () => dialog.close()));
    document.body.append(dialog);
    dialog.addEventListener('close', () => { URL.revokeObjectURL(url); dialog.remove(); }, { once: true });
    dialog.showModal();
  } catch (error) {
    message(error.message, true);
  }
}

async function uploadEvidence(order, phase, file) {
  if (!file) return;
  let bitmap;
  try {
    if (file.size > 12 * 1024 * 1024) throw new Error('Choose an image up to 12 MB.');
    bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height));
    const canvas = element('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const photo = canvas.toDataURL('image/jpeg', .7).split(',')[1];
    if (photo.length > 349528) throw new Error('Choose a smaller photo.');
    await apply('saveEvidence', { id: order.id, phase, photo });
  } catch (error) {
    message(error.message, true);
  } finally {
    bitmap?.close();
  }
}

function trackingMap(stop, location, stopLabel) {
  const pins = [
    { pin: stop, label: stopLabel, type: 'stop' },
    { pin: location, label: 'Rider', type: 'rider' }
  ].filter(({ pin }) => Number.isFinite(pin?.lat) && Number.isFinite(pin?.lon));
  if (!pins.length) return null;

  const tileSize = 256;
  const width = 320;
  const height = 192;
  const project = (pin, world) => {
    const radians = Math.max(-85.05112878, Math.min(85.05112878, pin.lat)) * Math.PI / 180;
    return { x: (pin.lon + 180) / 360 * world, y: (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2 * world };
  };

  let zoom = 14;
  let world;
  let points;
  while (true) {
    world = tileSize * 2 ** zoom;
    points = pins.map(pin => ({ ...pin, ...project(pin.pin, world) }));
    if (points.length === 2) {
      const delta = points[1].x - points[0].x;
      if (Math.abs(delta) > world / 2) points[1].x -= Math.sign(delta) * world;
    }
    const [first, second = points[0]] = points;
    if (!zoom || (Math.abs(first.x - second.x) <= width - 64 && Math.abs(first.y - second.y) <= height - 64)) break;
    zoom--;
  }

  const [first, second = points[0]] = points;
  const left = (first.x + second.x - width) / 2;
  const top = (first.y + second.y - height) / 2;
  const map = element('div', null, 'tracking-map');
  map.setAttribute('role', 'img');
  map.setAttribute('aria-label', 'Map showing ' + pins.map(pin => pin.label).join(' and '));
  const tiles = 2 ** zoom;
  for (let y = Math.floor(top / tileSize); y <= Math.floor((top + height) / tileSize); y++) {
    if (y < 0 || y >= tiles) continue;
    for (let x = Math.floor(left / tileSize); x <= Math.floor((left + width) / tileSize); x++) {
      const tile = element('img', null, 'tracking-tile');
      tile.alt = '';
      tile.loading = 'lazy';
      tile.src = 'https://tile.openstreetmap.org/' + zoom + '/' + ((x % tiles + tiles) % tiles) + '/' + y + '.png';
      tile.style.left = ((x * tileSize - left) / width * 100) + '%';
      tile.style.top = ((y * tileSize - top) / height * 100) + '%';
      map.append(tile);
    }
  }
  for (const point of points) {
    const marker = element('span', point.type === 'rider' ? 'R' : 'S', 'tracking-pin ' + point.type);
    marker.title = point.label;
    marker.style.left = ((point.x - left) / width * 100) + '%';
    marker.style.top = ((point.y - top) / height * 100) + '%';
    map.append(marker);
  }

  const figure = element('figure', null, 'tracking-figure');
  const caption = element('figcaption', pins.map(pin => (pin.type === 'rider' ? 'R' : 'S') + ' · ' + pin.label).join('    '));
  const attribution = element('a', '© OpenStreetMap contributors');
  Object.assign(attribution, { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener' });
  caption.append(attribution);
  figure.append(map, caption);
  return figure;
}

function trackingLocationText(at) {
  if (!at) return 'Waiting for the rider to share their location.';
  return (Date.now() - Date.parse(at) <= 90000 ? 'Rider location updated · ' : 'Last seen · location may be stale · ') + date(at);
}

function trackingSummary(order, job) {
  const panel = element('section', null, 'tracking-summary');
  const stop = job.trackingTarget;
  const location = job.location;
  const fresh = location && Date.now() - Date.parse(location.at) <= 90000;
  const status = element('p', trackingLocationText(location?.at), 'muted');
  status.dataset.riderLocationAt = location?.at || '';
  status.setAttribute('role', 'status');
  panel.append(element('strong', 'Live rider tracking'), element('p', 'Next stop · ' + job.trackingStop), status);
  const map = trackingMap(stop, location, job.trackingStop);
  if (map) panel.append(map);
  if (!stop) panel.append(element('p', 'No destination pin saved.', 'muted'));
  for (const [label, pin] of [['View destination pin', stop], ['View last rider position', location]]) {
    if (!pin) continue;
    const link = element('a', label, 'journey-link');
    const url = new URL('https://www.google.com/maps/search/');
    url.search = new URLSearchParams({ api: '1', query: pin.lat + ',' + pin.lon });
    Object.assign(link, { href: url.href, target: '_blank', rel: 'noopener' });
    panel.append(link);
  }
  if (state.routeEstimatesEnabled && fresh && stop) {
    const eta = element('p', '', 'muted');
    eta.setAttribute('role', 'status');
    const request = button('Get road ETA', async () => {
      request.disabled = true;
      eta.textContent = 'Getting an estimate…';
      try {
        const estimate = await api('orders/' + encodeURIComponent(order.id) + '/jobs/' + encodeURIComponent(job.id) + '/route');
        const seconds = Number(String(estimate.duration).replace(/s$/, ''));
        eta.textContent = Number.isFinite(seconds)
          ? 'Estimated travel time · ' + Math.ceil(seconds / 60) + ' min · Google Maps'
          : 'No estimate available.';
      } catch (error) {
        eta.textContent = error.message;
      } finally {
        request.disabled = false;
      }
    }, true);
    panel.append(request, eta);
  }
  return panel;
}

function orderCard(order, admin) {
  const section = element('section', null, 'order');
  section.dataset.orderId = order.id;
  const title = element('div', null, 'order-head');
  const status = element('span', order.status, 'status' + (order.status === 'disputed' ? ' alert' : ''));
  title.append(element('h3', order.number + (admin ? ' · ' + order.shopName : '')), status);
  section.append(title, element('p', 'Pickup ' + date(order.pickupAt) + ' · ' + money(order.total), 'muted'));
  section.append(list(order.items.map(item => item.quantity + ' ' + item.unit + ' · ' + item.name + (item.tag ? ' · ' + item.tag : ''))));
  const details = element('details');
  details.append(element('summary', 'Order details and timeline'), element('p', 'Pickup · ' + order.address));
  if (order.deliveryAddress && order.deliveryAddress !== order.address) details.append(element('p', 'Return · ' + order.deliveryAddress));
  if (order.promisedDeliveryAt) details.append(element('p', 'Promised delivery · ' + date(order.promisedDeliveryAt)));
  if (order.note) details.append(element('p', 'Care instructions · ' + order.note));
  if (order.reason) details.append(element('p', order.reason));
  if (order.resolution) details.append(element('p', 'Resolution · ' + order.resolution));
  if (order.issues.length) details.append(list(order.issues.map(issue =>
    (issue.resolvedAt ? 'Closed issue · ' : 'Issue · ') + issue.reason + (issue.resolution ? ' · ' + issue.resolution : ''))));
  if (!admin && order.laundryOtp) {
    section.append(element('p', 'Receiving PIN · ' + order.laundryOtp + ' · Share when you receive the clothes.'));
  }
  if (!admin && order.collectionOtp) {
    section.append(element('p', 'Collection PIN · ' + order.collectionOtp + ' · Share when you hand the clothes to the rider.'));
  }
  if (order.history.length) details.append(list(order.history.map(event => date(event.at) + ' · ' + event.status)));
  if (order.jobs.length) details.append(list(order.jobs.map(job => job.leg + ' · ' + job.status + [job.proof, job.dropoffProof, job.collectionProof].filter(Boolean).map(proof => ' · ' + proof).join(''))));
  if (admin && order.customer) details.append(element('p', 'Customer account · ' + order.customer, 'muted'));
  if (admin && order.review) {
    details.append(element('p', 'Review · laundry ' + order.review.business + '/5 · rider ' + order.review.rider + '/5'));
    if (order.review.comment) details.append(element('p', order.review.comment));
  }
  if (admin && order.supportNotes?.length) {
    details.append(element('h4', 'Internal notes'), list(order.supportNotes.map(note => date(note.at) + ' · ' + note.text)));
  }
  if (order.intakeCondition) details.append(element('p', 'Condition · ' + order.intakeCondition));
  if (order.intakeNote) details.append(element('p', 'Intake note · ' + order.intakeNote));
  for (const phase of order.evidenceStages || []) {
    details.append(button('View ' + phase + ' photo', () => viewEvidence(order, phase), true));
  }
  for (const job of order.jobs) {
    if (job.trackingStop) section.append(trackingSummary(order, job));
  }
  section.append(details);
  const actions = element('div', null, 'actions');
  const run = (action, data = {}) => apply(action, { id: order.id, ...data });
  if (order.status === 'placed') {
    actions.append(button('Accept order', () => run('accept')), button('Reject', () => ask('Reject order', [['reason', 'Reason']], run.bind(null, 'reject')), true));
  }
  if (admin) {
    order.issues.forEach((issue, index) => {
      if (!issue.resolvedAt && order.status !== 'disputed') actions.append(button('Close issue ' + (index + 1),
        () => ask('Close issue', [['reason', 'Resolution']], values => run('closeIssue', { issue: index, ...values })), true));
    });
    actions.append(button('Add internal note', () => ask('Add internal note', [['reason', 'Note']], run.bind(null, 'supportNote')), true));
    if (order.status === 'delivered') actions.append(button('Open dispute', () =>
      ask('Open dispute', [['reason', 'Reason']], run.bind(null, 'openDispute')), true));
    if (['placed', 'accepted'].includes(order.status)) actions.append(button('Cancel order', () =>
      ask('Cancel and credit order', [['reason', 'Reason']], run.bind(null, 'cancel')), true));
    for (const job of order.jobs.filter(job => !['cancelled', 'done'].includes(job.status))) {
      actions.append(button('Open ' + job.leg + ' in Dispatch', () => openDispatchJob(job.id), true));
    }
    if (order.status === 'disputed') {
      actions.append(button('Resolve dispute', () => ask('Resolve dispute', [['reason', 'Resolution'], ['amount', 'Refund in cents', 'number', '0']], values => run('resolve', { ...values, amount: Number(values.amount) }))));
    }
  } else {
    if (order.status === 'at laundry' || (order.status === 'picked up' && order.jobs.some(job => job.leg === 'pickup' && job.status === 'done'))) {
      actions.append(button('Confirm intake', () => ask('Confirm intake', [
        ...order.items.map(item => [item.id, item.name + ' (' + item.unit + ')', 'number', item.quantity]),
        ['condition', 'Garment condition', 'text', 'No visible issues'],
        ['intakeNote', 'Intake note', 'text', '']
      ], values => run('intake', {
        quantities: order.items.map(item => Number(values[item.id])),
        condition: values.condition, intakeNote: values.intakeNote
      })
      )));
    }
    for (const [phase, eligible] of [
      ['intake', ['at laundry', 'processing']], ['ready', ['processing', 'ready']]
    ]) {
      if (!eligible.includes(order.status)) continue;
      const input = element('input');
      Object.assign(input, { type: 'file', accept: 'image/*' });
      const label = element('label', 'Upload ' + phase + ' photo', 'field');
      label.append(input);
      input.onchange = async () => {
        input.disabled = true;
        await uploadEvidence(order, phase, input.files[0]);
        input.disabled = false;
      };
      actions.append(label);
    }
    if (order.status === 'processing') actions.append(button('Mark ready', () => run('ready')));
    if (order.status === 'ready' && order.jobs.some(job => job.leg === 'delivery' && job.status === 'open')) actions.append(button('Reopen cleaning', () => run('rework'), true));
    if (!['rejected', 'cancelled', 'failed pickup', 'completed'].includes(order.status)) {
      actions.append(button('Report issue', () => ask('Report issue', [['reason', 'Describe the issue']], run.bind(null, 'issue')), true));
    }
  }
  const kind = order.invoice ? 'invoice' : 'estimate';
  actions.append(button('Download ' + kind, () => downloadDocument(order, kind), true));
  actions.append(button('Download receipt', () => downloadDocument(order, 'receipt'), true));
  if (order.invoice) actions.append(button('Download QR tags', () => downloadDocument(order, 'tags'), true));
  if (order.creditNotes.length) actions.append(button('Download credit notes', () => downloadDocument(order, 'credit-notes'), true));
  section.append(actions);
  return section;
}
function renderOrders(admin) {
  if (!admin) {
    renderLaundryOrders();
    return;
  }
  const closed = new Set(['completed', 'cancelled', 'rejected', 'failed pickup']);
  officeQueue('Orders', state.orders, {
    id: order => order.id, title: order => order.number + ' · ' + order.shopName,
    subtitle: order => order.status + ' · ' + money(order.total),
    keywords: order => [order.id, order.customer, order.shop, order.status,
      ...order.items.map(item => item.tag), ...order.jobs.map(job => job.rider)],
    filters: { All: () => true, Active: order => !closed.has(order.status),
      Disputed: order => order.status === 'disputed', Closed: order => closed.has(order.status) },
    search: orderSearch, onSearch: query => { orderSearch = query; },
    selected: state.orders.find(order => order.number === orderSearch)?.id,
    detail: order => orderCard(order, true)
  });
}

function officeQueue(name, records, options) {
  const layout = element('div', null, 'office-split');
  const queue = element('section', null, 'card office-queue');
  const detail = element('section', null, 'office-detail');
  const rows = element('div', null, 'orders');
  const search = element('input');
  Object.assign(search, { type: 'search', placeholder: options.searchLabel || 'Search ' + name.toLowerCase(), value: options.search || '' });
  search.setAttribute('aria-label', search.placeholder);
  const tabs = element('div', null, 'laundry-tabs');
  const groups = options.filters || { All: () => true };
  let filter = officeFilters.get(name) || Object.keys(groups)[0];
  if (options.selected) officeSelections.set(name, options.selected);
  const fill = () => {
    const query = search.value.trim().toLowerCase();
    const visible = records.filter(record => groups[filter](record) &&
      (options.matches ? options.matches(record, query) :
        [options.title(record), options.subtitle(record), ...(options.keywords?.(record) || [])]
          .join(' ').toLowerCase().includes(query)));
    options.onCount?.(visible.length);
    const selected = visible.find(record => options.id(record) === officeSelections.get(name));
    const list = options.group
      ? [...visible].sort((left, right) => options.group(left).localeCompare(options.group(right)))
      : visible;
    const entries = [];
    let previousGroup;
    for (const record of list) {
      const group = options.group?.(record);
      if (group && group !== previousGroup) {
        entries.push(element('h3', group, 'muted'));
        previousGroup = group;
      }
      const item = button('', () => {
        officeSelections.set(name, options.id(record));
        for (const row of rows.querySelectorAll('button.office-record')) row.setAttribute('aria-pressed', String(row === item));
        detail.replaceChildren(options.detail(record));
      }, true);
      item.classList.add('office-record');
      item.setAttribute('aria-pressed', String(record === selected));
      item.append(element('strong', options.title(record)), element('small', options.subtitle(record), 'muted'));
      entries.push(item);
    }
    rows.replaceChildren(...entries);
    if (!visible.length) rows.append(laundryEmpty('No matching records', 'Change the filter or check back as activity comes in.'));
    detail.replaceChildren(selected ? options.detail(selected)
      : card('Details', [laundryEmpty('Select a record', 'Open an item to view details and available actions.', '☷')]));
  };
  for (const label of Object.keys(groups)) {
    const control = button(label, () => {
      filter = label;
      officeFilters.set(name, label);
      for (const item of tabs.children) item.setAttribute('aria-pressed', String(item === control));
      fill();
    }, true);
    control.setAttribute('aria-pressed', String(label === filter));
    tabs.append(control);
  }
  search.oninput = () => {
    options.onSearch?.(search.value);
    fill();
  };
  for (const control of options.controls || []) {
    control.querySelector('select').addEventListener('change', fill);
  }
  queue.append(search, ...(options.controls || []), tabs, rows);
  layout.append(queue, detail);
  content.append(layout);
  fill();
}

function laundryEmpty(title, copy, icon = '▤') {
  const empty = element('div', null, 'laundry-empty');
  const symbol = element('span', icon);
  symbol.setAttribute('aria-hidden', 'true');
  empty.append(symbol, element('h3', title), element('p', copy, 'muted'));
  return empty;
}

function renderLaundryOrders() {
  const layout = element('div', null, 'laundry-order-layout');
  const queue = element('section', null, 'card laundry-order-queue');
  const detail = element('section', null, 'card laundry-order-detail');
  const search = element('input');
  Object.assign(search, { type: 'search', value: orderSearch, placeholder: 'Search order, customer reference or status' });
  search.setAttribute('aria-label', 'Search orders');
  const filters = element('div', null, 'laundry-tabs');
  filters.setAttribute('aria-label', 'Order status');
  const rows = element('div', null, 'orders');
  const groups = {
    All: () => true,
    'Needs action': status => ['placed', 'at laundry', 'disputed'].includes(status),
    'In progress': status => ['accepted', 'picked up', 'processing', 'out for delivery', 'delivered'].includes(status),
    Ready: status => status === 'ready',
    Closed: status => ['completed', 'cancelled', 'rejected', 'failed pickup'].includes(status)
  };
  const renderSelection = () => {
    const order = state.orders.find(item => item.id === selectedOrder);
    detail.replaceChildren(order ? orderCard(order, false)
      : laundryEmpty('Select an order', 'Open an order to accept it, confirm intake or mark it ready.', '☷'));
  };
  const fill = () => {
    const query = orderSearch.trim().toLowerCase();
    const visible = state.orders.filter(order => groups[orderFilter](order.status) &&
      [order.number, order.customer, order.status, ...order.items.map(item => item.tag)]
        .join(' ').toLowerCase().includes(query));
    visible.sort((a, b) => Number(groups['Needs action'](b.status)) - Number(groups['Needs action'](a.status)));
    if (!visible.some(order => order.id === selectedOrder)) {
      selectedOrder = visible.find(order => query && order.number.toLowerCase() === query)?.id;
    }
    rows.replaceChildren(...visible.map(order => {
      const item = button('', () => {
        selectedOrder = order.id;
        for (const row of rows.children) row.setAttribute('aria-pressed', String(row === item));
        renderSelection();
      }, true);
      item.classList.add('laundry-order-row');
      item.setAttribute('aria-pressed', String(order.id === selectedOrder));
      item.append(element('strong', order.number), element('span', order.status, 'status'),
        element('small', date(order.pickupAt) + ' · ' + money(order.total), 'muted'));
      return item;
    }));
    if (!visible.length) rows.append(laundryEmpty(state.orders.length ? 'No matching orders' : 'No orders yet',
      state.orders.length ? 'Try another search or filter.' : 'New bookings appear here with the next action highlighted.'));
    renderSelection();
  };
  for (const label of Object.keys(groups)) {
    const filter = button(label, () => {
      orderFilter = label;
      for (const item of filters.children) item.setAttribute('aria-pressed', String(item === filter));
      fill();
    }, true);
    filter.setAttribute('aria-pressed', String(label === orderFilter));
    filters.append(filter);
  }
  search.oninput = () => {
    orderSearch = search.value;
    fill();
  };
  queue.append(search, filters, rows);
  layout.append(queue, detail);
  content.append(layout);
  fill();
}

function renderStorefront(shop) {
  const page = element('div', null, 'laundry-storefront');
  const stack = element('div', null, 'laundry-stack');
  const status = element('section', null, 'card');
  const statusHead = element('div', null, 'order-head');
  statusHead.append(element('h2', 'Status'), element('span', shop.bookable ? 'Bookable'
    : shop.paused ? 'Paused' : shop.verificationStatus === 'suspended' ? 'Suspended'
    : shop.verified ? 'Setup incomplete' : shop.approvalSubmittedAt ? 'Pending approval' : 'Not submitted', 'status'));
  status.append(statusHead);
  if (!shop.bookable) {
    const reasons = [];
    if (!shop.verified) reasons.push(shop.verificationStatus === 'suspended'
      ? 'This storefront is suspended.' : 'Laundora approval is pending.');
    if (!shop.address || !shop.hours) reasons.push('Add storefront details.');
    if (!shop.services.some(service => service.offered !== false)) reasons.push('Add or turn on at least one service.');
    else if (!shop.catalogConfirmed) reasons.push('Review your service catalog and prices.');
    if (shop.paused) reasons.push('New bookings are paused.');
    const warning = element('div', null, 'laundry-warning');
    warning.append(element('strong', 'Why customers cannot book yet'), list(reasons));
    status.append(warning);
    if (!shop.verified && !shop.approvalSubmittedAt && shop.address && shop.hours && shop.catalogConfirmed &&
        shop.services.some(service => service.offered !== false)) {
      status.append(button('Submit for approval', () => apply('submitApproval')));
    }
  }

  const form = element('form', null, 'card storefront-form');
  const fields = element('div', null, 'storefront-fields');
  const address = field('address', 'Address *', 'text', shop.address || '');
  address.classList.add('storefront-full');
  address.querySelector('input').autocomplete = 'street-address';
  const district = field('district', 'District (optional)', 'text', shop.district || '');
  district.querySelector('input').required = false;
  const postal = field('postalCode', 'Postal code (optional)', 'text', shop.postalCode || '');
  Object.assign(postal.querySelector('input'), { required: false, maxLength: 12, autocomplete: 'postal-code' });
  const daysLabel = element('label', 'Operating days', 'field');
  const days = element('select');
  days.name = 'operatingDays';
  for (const day of ['Mon–Sat', 'Mon–Fri', 'Every day', 'Custom']) days.append(element('option', day));
  days.value = shop.operatingDays || (shop.hours ? 'Custom' : 'Mon–Sat');
  daysLabel.append(days);
  const opens = field('opens', 'Opens *', 'time', shop.opens || '');
  const closes = field('closes', 'Closes *', 'time', shop.closes || '');
  const hours = field('hours', 'Operating hours *', 'text', shop.hours || '');
  const updateSchedule = () => {
    const custom = days.value === 'Custom';
    for (const node of [opens, closes, hours]) {
      node.hidden = node === hours ? !custom : custom;
      node.querySelector('input').disabled = node.hidden;
    }
  };
  days.onchange = updateSchedule;
  updateSchedule();
  const turnaround = field('turnaroundHours', 'Estimated turnaround (hours)', 'number',
    shop.turnaroundHours || Number.parseInt(shop.turnaround, 10) || '');
  Object.assign(turnaround.querySelector('input'), { min: '1', max: '336' });
  const description = element('label', 'Short description', 'field storefront-full');
  const bio = element('textarea');
  Object.assign(bio, { name: 'description', value: shop.description || '', maxLength: 500, rows: 3 });
  description.append(bio);
  const pause = element('label', null, 'storefront-toggle storefront-full');
  const checkbox = element('input');
  Object.assign(checkbox, { type: 'checkbox', name: 'paused', checked: shop.paused });
  pause.append(checkbox, element('span', 'Pause new bookings'));
  const lat = field('pinLat', 'Laundry latitude', 'text', shop.shopPin?.lat ?? '');
  const lon = field('pinLon', 'Laundry longitude', 'text', shop.shopPin?.lon ?? '');
  for (const label of [lat, lon]) {
    Object.assign(label.querySelector('input'), { required: false, inputMode: 'decimal' });
  }
  const locate = button('Use my current location', () => {
    if (!navigator.geolocation) {
      message('Location is unavailable. Enter the pin coordinates instead.', true);
      return;
    }
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      lat.querySelector('input').value = coords.latitude.toFixed(6);
      lon.querySelector('input').value = coords.longitude.toFixed(6);
      confirmPin.checked = false;
    }, () => message('Location permission was denied. Enter the pin coordinates instead.', true),
    { enableHighAccuracy: true, timeout: 10000 });
  }, true);
  const confirmLabel = element('label', null, 'storefront-toggle storefront-full');
  const confirmPin = element('input');
  Object.assign(confirmPin, { type: 'checkbox', checked: Boolean(shop.pinConfirmedAt) });
  confirmLabel.append(confirmPin, element('span', 'I confirm this pin is at the laundry entrance'));
  for (const node of [lat, lon, address]) node.querySelector('input').addEventListener('input', () => { confirmPin.checked = false; });
  locate.classList.add('storefront-full');
  fields.append(address, district, postal, daysLabel, opens, closes, hours, turnaround, description, lat, lon, locate, confirmLabel, pause);
  form.append(element('h2', 'Details'), fields, element('button', 'Save storefront'));
  form.onsubmit = event => {
    event.preventDefault();
    const { pinLat, pinLon, ...values } = Object.fromEntries(new FormData(form));
    const hasPin = Boolean(pinLat.trim() || pinLon.trim());
    if (hasPin && (!pinLat.trim() || !pinLon.trim() || !confirmPin.checked ||
        !Number.isFinite(Number(pinLat)) || !Number.isFinite(Number(pinLon)))) {
      message('Enter both coordinates and confirm the laundry entrance pin, or clear both fields.', true);
      return;
    }
    apply('storefront', {
      shopPin: hasPin ? { lat: Number(pinLat), lon: Number(pinLon) } : null,
      ...values, hours: values.hours || values.operatingDays + ' · ' + values.opens + '–' + values.closes,
      turnaroundHours: Number(values.turnaroundHours), paused: checkbox.checked,
      services: shop.services.map(service => ({ id: service.id, price: service.price }))
    });
  };

  const preview = element('section', null, 'card laundry-preview');
  preview.append(element('p', 'What customers see', 'partner-kicker'), element('h2', shop.name),
    element('p', shop.address || 'No address saved yet', 'muted'));
  for (const [label, value] of [
    ['Hours', shop.hours || 'Not set'], ['Turnaround', shop.turnaround || 'Not set'],
    ['Map pin', shop.pinConfirmedAt ? 'Entrance confirmed' : 'Not set'],
    ['Services', shop.services.filter(service => service.offered !== false).length + ' active'], ['Postal code', shop.postalCode || 'Not set']
  ]) {
    const row = element('div', null, 'laundry-value-row');
    row.append(element('span', label, 'muted'), element('strong', value));
    preview.append(row);
  }
  if (shop.description) preview.append(element('p', shop.description, 'muted'));
  preview.append(element('span', shop.bookable ? 'Bookable' : 'Not bookable', 'status'));
  stack.append(status, form);
  page.append(stack, preview);
  content.append(page);
}

function editCatalogService(service = {}) {
  const editor = document.querySelector('#service-editor');
  const form = editor.querySelector('form');
  const status = editor.querySelector('[role="status"]');
  const submit = form.querySelector('[type="submit"]');
  editor.querySelector('h2').textContent = service.id ? 'Edit service' : 'Add service';
  form.reset();
  status.textContent = '';
  form.elements.namedItem('name').value = service.name || '';
  form.elements.namedItem('serviceType').value = service.serviceType || 'Wash & iron';
  form.elements.namedItem('unit').value = service.unit || '';
  form.elements.namedItem('price').value = service.id ? (service.price / 100).toFixed(2) : '';
  form.querySelector('.service-currency').textContent = 'Price per unit (' + state.currency + ') *';
  form.onsubmit = async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    const key = token;
    const current = ++revision;
    activeActions++;
    submit.disabled = true;
    status.textContent = '';
    try {
      const data = await api('actions', {
        action: 'catalog', operation: service.id ? 'edit' : 'add', service: service.id,
        ...values, price: Math.round(Number(values.price) * 100)
      });
      if (key !== token || current !== revision) return;
      state = data;
      editor.close();
      message('Service saved. New bookings use this price.');
      render();
      header.querySelector('button')?.focus();
    } catch (error) {
      if (key !== token) return;
      if (error.status === 401) {
        editor.close();
        workspaceError(error);
      } else status.textContent = error.message;
    } finally {
      submit.disabled = false;
      activeActions--;
    }
  };
  editor.showModal();
}

function partnerTable(labels) {
  const table = element('table', null, 'partner-table');
  const heading = table.createTHead().insertRow();
  for (const label of labels) {
    const column = element('th', label);
    column.scope = 'col';
    heading.append(column);
  }
  return table;
}

function renderCatalog(shop) {
  content.append(element('p', 'New prices apply to new bookings only. Existing bookings keep the unit price they were quoted.', 'laundry-notice'));
  if (!shop.services.length) {
    const empty = laundryEmpty('No services yet', 'Add your first service with a price and unit. Customers cannot book a shop with an empty catalog.', '◇');
    empty.append(button('Add your first service', () => editCatalogService()));
    content.append(card('Catalog', [empty], 'card partner-table-wrap'));
    return;
  }
  const table = partnerTable(['Service', 'Type', 'Unit', 'Price', 'Availability', 'Actions']);
  const body = table.createTBody();
  for (const service of shop.services) {
    const row = body.insertRow();
    for (const value of [service.name, service.serviceType || '—', 'per ' + service.unit, money(service.price)]) {
      row.insertCell().textContent = value;
    }
    const offered = service.offered !== false;
    row.insertCell().append(element('span', offered ? '✓ Offered' : 'Turned off', offered ? 'status partner-offered' : 'status'));
    const actions = element('div', null, 'partner-actions');
    const edit = button('Edit', () => editCatalogService(service), true);
    const toggle = button(offered ? 'Turn off' : 'Turn on', () =>
      apply('catalog', { operation: 'availability', service: service.id, offered: !offered }), true);
    edit.setAttribute('aria-label', 'Edit ' + service.name);
    toggle.setAttribute('aria-label', toggle.textContent + ' ' + service.name);
    actions.append(edit, toggle);
    row.insertCell().append(actions);
  }
  const wrap = element('section', null, 'card partner-table-wrap');
  wrap.append(table);
  content.append(wrap);
}

function renderLaundryEarnings() {
  const stats = element('div', null, 'cards');
  for (const [label, amount, description] of [
    ['Available', state.balance, 'Ready to pay out'],
    ['Pending', state.pendingEarnings, 'Estimated shop share of unsettled orders'],
    ['Gross order value', state.grossOrderValue, 'Before deductions']
  ]) {
    const tile = metric(label, money(amount || 0));
    tile.append(element('small', description, 'muted'));
    stats.append(tile);
  }
  const table = partnerTable(['Order', 'Entry', 'Status', 'Your share']);
  const body = table.createTBody();
  const orders = new Map(state.orders.map(order => [order.id, order.number]));
  for (const entry of [...(state.settlements || [])].reverse()) {
    const row = body.insertRow();
    const ref = orders.get(entry.reference);
    if (ref) row.insertCell().append(button(ref, () => navigate('Orders', ref), true));
    else row.insertCell().textContent = entry.reference;
    for (const value of ['Credit · ' + date(entry.at), 'Settled', money(entry.amount)]) row.insertCell().textContent = value;
  }
  if (!body.rows.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = 4;
    cell.textContent = 'No earnings yet.';
  }
  content.append(stats, card('Settlement history', [table], 'card partner-table-wrap'));
  if (state.payouts.length) content.append(card('Payout requests', [list(state.payouts.map(payout =>
    money(payout.amount) + ' · ' + payout.status + ' · ' + date(payout.at) + (payout.reason ? ' · ' + payout.reason : '')
  ))]));
}

function renderLaundryTeam() {
  const layout = element('div', null, 'laundry-storefront');
  const form = element('form', null, 'card partner-team-form');
  const result = element('div');
  result.setAttribute('role', 'status');
  const submit = element('button', 'Create invite code');
  const join = entryLink('Join a team', '/business#join');
  join.target = '_blank';
  join.rel = 'noopener';
  const help = element('p', 'Staff use the invitation to join. ', 'muted');
  help.append(join);
  form.append(element('h2', 'Invite a team member'), field('email', 'Their email *', 'email'),
    element('p', 'The code works once for this email and expires after 24 hours.', 'muted'), submit, result, help);
  form.onsubmit = async event => {
    event.preventDefault();
    const key = token;
    const { email } = Object.fromEntries(new FormData(form));
    submit.disabled = true;
    result.replaceChildren();
    try {
      const { code } = await api('auth/staff-invites', { email }, key);
      if (key !== token || !form.isConnected) return;
      const receipt = element('div', null, 'partner-invite');
      const field = element('input');
      Object.assign(field, { value: code, readOnly: true });
      field.setAttribute('aria-label', 'Share this invitation code');
      receipt.append(element('strong', 'Share this code'), field,
        element('p', 'For ' + email + ' · Single use · Expires ' + date(new Date(Date.now() + 86400000).toISOString()), 'muted'));
      result.replaceChildren(receipt);
      field.select();
    } catch (error) {
      if (key === token && form.isConnected) workspaceError(error);
    } finally {
      submit.disabled = false;
    }
  };
  const rows = element('div', null, 'laundry-stack');
  rows.textContent = 'Loading members…';
  const side = card('Members', [rows]);
  layout.append(form, side);
  content.append(layout);
  const key = token;
  api('auth/team', undefined, key).then(members => {
    if (key !== token || !rows.isConnected) return;
    rows.replaceChildren(...members.map(member => {
      const row = element('div', null, 'laundry-value-row');
      const person = element('div');
      person.append(element('strong', member.name || member.email), element('p', member.email, 'muted'));
      row.append(person, element('span', member.disabled ? 'Suspended' : member.role === 'business' ? 'Owner' : 'Staff', 'status'));
      return row;
    }));
    if (!members.length) rows.textContent = 'No team members yet.';
  }).catch(error => {
    if (key === token && rows.isConnected) rows.textContent = error.message;
  });
}

function partnerStatus(partner) {
  if (partner.verified) return 'Approved';
  if (partner.verificationStatus === 'suspended') return 'Suspended';
  return partner.approvalRequired && !partner.approvalSubmittedAt ? 'Not submitted' : 'Pending approval';
}

function partnerApprovalButton(partner, kind, location) {
  if (!partner.verified && partner.approvalRequired && !partner.approvalSubmittedAt) return [];
  const label = partner.verified ? 'Suspend partner' : 'Approve partner';
  return [button(label, () => ask(label, [['reason', 'Reason']], values => apply('verify', {
    partner: partner.id, kind, verified: !partner.verified, ...values,
    ...(location ? { directoryLocation: location } : {})
  })))];
}

function renderPartners() {
  const selected = officeFilters.get('Partners view') || 'Registered partners';
  const tabs = element('div', null, 'laundry-tabs');
  for (const view of ['Registered partners', 'Location directory']) {
    const control = button(view, () => {
      officeFilters.set('Partners view', view);
      render();
      content.querySelector('[aria-pressed="true"]').focus();
    }, true);
    control.setAttribute('aria-pressed', String(selected === view));
    tabs.append(control);
  }
  content.append(tabs);
  if (selected === 'Location directory') {
    renderPartnerDirectory();
    return;
  }
  const status = partnerStatus;
  const partners = [
    ...state.shops.map(shop => ({ ...shop, kind: 'shop' })),
    ...state.riders.map(rider => ({ ...rider, kind: 'rider' }))
  ];
  officeQueue('Partners', partners, {
    id: partner => partner.kind + ':' + partner.id,
    title: partner => partner.name,
    subtitle: partner => (partner.kind === 'shop' ? 'Laundry' : 'Rider') + ' · ' + status(partner),
    keywords: partner => [partner.address, partner.postalCode, partner.serviceArea, partner.district],
    filters: { All: () => true, Pending: partner => status(partner) === 'Pending approval',
      'Not submitted': partner => status(partner) === 'Not submitted', Approved: partner => partner.verified, Suspended: partner => status(partner) === 'Suspended' },
    detail: partner => card(partner.name, [
      element('p', status(partner), 'status'),
      element('p', [partner.address, partner.postalCode, partner.district || partner.serviceArea].filter(Boolean).join(' · '), 'muted'),
      ...partnerApprovalButton(partner, partner.kind),
      button('View orders', () => navigate('Orders', partner.id), true)
    ])
  });
}
function directorySelect(label, values, selected, emptyLabel) {
  const wrapper = element('label', label, 'field');
  const select = element('select');
  if (emptyLabel) select.append(new Option(emptyLabel, ''));
  for (const value of values) select.append(new Option(value, value));
  select.value = selected || '';
  wrapper.append(select);
  return wrapper;
}

function partnerLocationCard(location, statuses) {
  const address = location.street + ', ' + location.city + ', ' + location.region + ' ' + location.zip;
  const map = element('a', 'Open in Maps');
  map.href = 'https://www.google.com/maps/search/?' + new URLSearchParams({ api: '1', query: address });
  map.target = '_blank';
  map.rel = 'noopener noreferrer';
  const form = element('form');
  const status = directorySelect('Outreach status', statuses, location.status);
  const linked = state.shops.find(shop => shop.id === location.shop);
  const shops = [...state.shops].sort((left, right) => left.name.localeCompare(right.name));
  const accounts = directorySelect('Registered laundry account', [], '', 'No account linked');
  const account = accounts.querySelector('select');
  for (const shop of shops) {
    const address = [shop.address, shop.postalCode].filter(Boolean).join(' · ');
    account.append(new Option(address ? shop.name + ' — ' + address : shop.name, shop.id));
  }
  account.value = location.shop || '';
  const noteLabel = element('label', 'Contact, services, and follow-up notes', 'field');
  const note = element('textarea');
  Object.assign(note, { value: location.note, rows: 5, maxLength: 2000 });
  noteLabel.append(note);
  const save = element('button', 'Save location');
  form.append(accounts, status, noteLabel, save);
  form.onsubmit = async event => {
    event.preventDefault();
    save.disabled = true;
    try {
      await apply('saveDallasOutreach', { id: location.id, shop: account.value, status: status.querySelector('select').value, note: note.value });
    } finally {
      save.disabled = false;
    }
  };
  return card(location.name, [
    element('p', address), element('p', location.area, 'muted'), map,
    ...(location.updatedAt ? [element('p', 'Updated ' + date(location.updatedAt), 'muted')] : []),
    form,
    ...(linked ? [
      element('h4', 'Linked storefront'),
      element('p', linked.name + ' · ' + partnerStatus(linked)),
      element('p', [linked.address, linked.postalCode, linked.hours].filter(Boolean).join(' · '), 'muted'),
      list(linked.services.filter(service => service.offered !== false).map(service => service.name)),
      ...partnerApprovalButton(linked, 'shop', location.id)
    ] : [element('p', 'Link a registered laundry to review its storefront for approval.', 'muted')])
  ]);
}

async function renderPartnerDirectory() {
  const intro = element('p', 'Loading partner locations…', 'muted');
  content.append(intro);
  const key = token;
  try {
    const { locations, statuses, source } = await api('admin/dallas-directory', undefined, key);
    if (key !== token || !intro.isConnected) return;
    intro.textContent = 'Source: ' + source + ' · Verify locations and services before onboarding.';
    const count = element('p', '', 'muted');
    count.setAttribute('role', 'status');
    content.append(count);

    const filterKey = 'Partner locations';
    const saved = officeFilters.get('Partner location filters') || {};
    const groupingFields = { State: 'region', City: 'city', Area: 'area', 'ZIP code': 'zip' };
    const grouping = directorySelect('Group by', Object.keys(groupingFields), saved.group || 'State');
    const region = directorySelect('State', [...new Set(locations.map(row => row.region))].sort(), saved.region, 'All states');
    const city = directorySelect('City', [...new Set(locations.map(row => row.city))].sort(), saved.city, 'All cities');
    const area = directorySelect('Area', [...new Set(locations.map(row => row.area))].sort(), saved.area, 'All areas');
    const groupSelect = grouping.querySelector('select');
    const regionSelect = region.querySelector('select');
    const citySelect = city.querySelector('select');
    const areaSelect = area.querySelector('select');
    for (const [name, select] of [['group', groupSelect], ['region', regionSelect], ['city', citySelect], ['area', areaSelect]]) {
      select.addEventListener('change', () => {
        saved[name] = select.value;
        officeFilters.set('Partner location filters', saved);
      });
    }
    const normalize = text => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    officeQueue(filterKey, locations, {
      id: row => row.id,
      title: row => row.name,
      subtitle: row => row.street + ', ' + row.city + ' · ' + row.zip + ' · ' + row.status,
      searchLabel: 'Search by name, address, or ZIP code',
      search: saved.query,
      onSearch: value => {
        saved.query = value;
        officeFilters.set('Partner location filters', saved);
      },
      controls: [grouping, region, city, area],
      group: row => row[groupingFields[groupSelect.value]],
      filters: { All: () => true, Unlinked: row => !row.shop,
        'Pending approval': row => state.shops.some(shop => shop.id === row.shop && partnerStatus(shop) === 'Pending approval'),
        Approved: row => state.shops.some(shop => shop.id === row.shop && shop.verified),
        ...Object.fromEntries(statuses.map(status => [status, row => row.status === status])) },
      onCount: visible => { count.textContent = visible + ' of ' + locations.length + ' locations'; },
      matches: (row, query) => {
        if ((regionSelect.value && row.region !== regionSelect.value) || (citySelect.value && row.city !== citySelect.value) || (areaSelect.value && row.area !== areaSelect.value)) return false;
        const haystack = normalize([row.name, row.street, row.city, row.region, row.zip, row.area].join(' '));
        return normalize(query).split(' ').every(term => haystack.includes(term));
      },
      detail: row => partnerLocationCard(row, statuses)
    });
  } catch (error) {
    if (key !== token || !intro.isConnected) return;
    intro.textContent = 'Partner locations could not be loaded.';
    workspaceError(error);
  }
}

function renderFinance() {
  content.append(element('p', 'Pilot simulation. Payout decisions do not move real money.', 'laundry-notice'));
  const summary = element('div', null, 'cards');
  summary.append(metric('Funds held', money(state.fundsHeld)),
    metric('Platform revenue', money(state.platformRevenue)), metric('Platform commission', state.commission + '%'));
  content.append(summary);
  const payouts = partnerTable(['Account', 'Requested', 'Amount', 'Status', 'Actions']);
  const requests = payouts.createTBody();
  for (const payout of [...state.payouts].reverse()) {
    const row = requests.insertRow();
    for (const value of [payout.account || payout.owner, date(payout.at), money(payout.amount), payout.status]) {
      row.insertCell().textContent = value;
    }
    const actions = row.insertCell();
    if (payout.status === 'pending') {
      actions.append(button('Approve', () => {
        if (window.confirm('Approve this simulated payout of ' + money(payout.amount) + '?')) {
          apply('approvePayout', { payout: payout.id });
        }
      }), button('Decline', () => ask('Decline payout and return funds', [['reason', 'Reason']], values =>
        apply('declinePayout', { payout: payout.id, ...values })), true));
    } else actions.textContent = payout.reason || '—';
  }
  if (!requests.rows.length) {
    const empty = requests.insertRow().insertCell();
    empty.colSpan = 5;
    empty.textContent = 'No payout requests yet.';
  }
  content.append(card('Payout workflow', [payouts], 'card partner-table-wrap'));
  const ledger = partnerTable(['Reference', 'From', 'To', 'Amount', 'Recorded']);
  const movements = ledger.createTBody();
  const orders = new Map(state.orders.map(order => [order.id, order.number]));
  for (const entry of state.ledger.slice(-50).reverse()) {
    const row = movements.insertRow();
    const order = orders.get(entry.reference);
    const reference = row.insertCell();
    if (order) reference.append(button(order, () => navigate('Orders', order), true));
    else reference.textContent = entry.reference;
    for (const value of [entry.from, entry.to, money(entry.amount), date(entry.at)]) row.insertCell().textContent = value;
  }
  if (!movements.rows.length) {
    const empty = movements.insertRow().insertCell();
    empty.colSpan = 5;
    empty.textContent = 'No ledger activity yet.';
  }
  content.append(card('Ledger · economic events', [ledger], 'card partner-table-wrap'));
  const changes = [...state.audit].reverse().filter(entry => entry.action === 'commission');
  const change = button('Change commission', () => ask('Set commission',
    [['percent', 'Percentage', 'number', state.commission], ['reason', 'Reason']], values =>
      apply('commission', { percent: Number(values.percent), reason: values.reason })));
  content.append(card('Commission history', [change, changes.length ? list(changes.map(entry =>
    [date(entry.at), entry.actor, entry.percent === undefined ? 'Rate updated'
      : entry.previousPercent + '% → ' + entry.percent + '%', entry.reason].filter(Boolean).join(' · ')
  )) : element('p', 'No commission changes recorded.', 'muted')], 'card partner-table-wrap'));
}
function renderEmailPreferences(container = content, showUnavailable = false) {
  const section = card('Email updates', []);
  container.append(section);
  const key = token;
  const refresh = async () => {
    const preferences = await api('auth/email', undefined, key);
    if (key !== token || !section.isConnected) return;
    section.replaceChildren(element('h3', 'Email updates'));
    if (!preferences.available) {
      if (showUnavailable) section.append(element('p', 'Email delivery is currently unavailable.', 'muted'));
      else section.remove();
      return;
    }
    if (!preferences.verified) {
      section.append(button('Send verification code', () => update({ action: 'request' }, 'Verification code queued.')));
      section.append(button('Enter verification code', () => ask('Verify email', [['code', 'Code']], values =>
        update({ action: 'confirm', code: values.code }, 'Email verified.')
      ), true));
    } else {
      section.append(element('p', preferences.updates ? 'Email updates are on.' : 'Email updates are off.', 'muted'));
      section.append(button(preferences.updates ? 'Turn off email updates' : 'Turn on email updates',
        () => update({ action: 'updates', enabled: !preferences.updates }, 'Email preference saved.')));
    }
  };
  const update = async (payload, success) => {
    try {
      await api('auth/email', payload, key);
      if (key !== token || !section.isConnected) return;
      message(success);
      await refresh();
    } catch (error) {
      if (key === token && section.isConnected) message(error.message, true);
    }
  };
  refresh().catch(error => {
    if (key === token && section.isConnected) message(error.message, true);
  });
}

const sectionIcons = {
  Dashboard: '▦', Orders: '▤', Storefront: '◇', Catalog: '▧', Team: '⊕', Earnings: '¤',
  Updates: '◌', Partners: '◇', Finance: '¤', Audit: '≡', Settings: '⚙',
  Overview: '▦', 'Live journey': '↔', 'Design system': '◈', Dispatch: '↝', Support: '?', Accounts: '⊕', 'Rider performance': '↗', 'Laundry performance': '▥'
};

function navigate(section, query = '') {
  tab = section;
  if (query || section !== 'Orders') orderSearch = query;
  if (query) orderFilter = 'All';
  message('');
  render();
  header.querySelector('h1').setAttribute('tabindex', '-1');
  header.querySelector('h1').focus();
}

function dashboardOrders(shop) {
  const section = element('section', null, 'dashboard-orders');
  const head = element('div', null, 'dashboard-section-head');
  head.append(element('h2', 'Recent orders'), button('View all orders', () => navigate('Orders'), true));
  section.append(head);
  if (!state.orders.length) {
    const symbol = element('span', '▤', 'dashboard-empty-symbol');
    symbol.setAttribute('aria-hidden', 'true');
    const empty = element('div', null, 'dashboard-empty');
    empty.append(symbol, element('h3', 'No orders yet'), element('p', shop.bookable
      ? 'Customer bookings will appear here.' : 'Customer bookings will appear here when your storefront is ready.', 'muted'));
    section.append(empty);
    return section;
  }
  const cards = element('div', null, 'dashboard-order-strip');
  for (const order of state.orders.slice(0, 3)) {
    const tile = element('article', null, 'dashboard-order-tile');
    const top = element('div', null, 'order-head');
    const theme = order.status === 'placed' || order.status === 'disputed' ? ' alert' : '';
    top.append(element('h3', order.number), element('span', order.status, 'status' + theme));
    const services = order.items.map(item => item.name).filter(Boolean).join(', ');
    tile.append(top, element('p', services || 'Laundry services', 'muted'),
      element('p', 'Pickup · ' + date(order.pickupAt), 'muted'),
      element('strong', money(order.total)),
      button('Open order', () => navigate('Orders', order.number), true));
    cards.append(tile);
  }
  section.append(cards);
  return section;
}

const analyticsDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

function formatAnalyticsDate(day) {
  return analyticsDate.format(new Date(day.date + 'T00:00:00Z'));
}

function dailyChart(days, series, label, emptyText) {
  const group = element('div', null, 'analytics-chart');
  const legend = element('ul', null, 'analytics-legend');
  for (const item of series) legend.append(element('li', item.label, 'analytics-' + item.key));
  group.append(legend);

  const peak = Math.max(...days.flatMap(day => series.map(item => day[item.key])));
  if (peak === 0) group.append(element('p', emptyText, 'analytics-empty'));
  const area = element('div', null, 'analytics-bars');
  area.setAttribute('aria-hidden', 'true');
  const scale = element('div', null, 'analytics-scale');
  const displayPeak = peak || (series[0].key === 'earnings' ? 100 : 1);
  scale.append(element('span', series[0].format(displayPeak)), element('span', series[0].format(0)));
  const columns = element('div', null, 'analytics-columns');
  for (const day of days) {
    const column = element('div', null, 'analytics-column');
    column.title = formatAnalyticsDate(day) + ' · ' + series.map(item => item.label + ': ' + item.format(day[item.key])).join(' · ');
    for (const item of series) {
      const bar = element('span', null, 'analytics-bar analytics-' + item.key);
      bar.style.height = day[item.key] === 0 ? '2px' : (day[item.key] / peak * 100) + '%';
      if (day[item.key] === 0) bar.classList.add('analytics-zero');
      column.append(bar);
    }
    columns.append(column);
  }
  area.append(scale, columns);
  const dates = element('div', null, 'analytics-dates');
  dates.setAttribute('aria-hidden', 'true');
  for (const day of new Set([days[0], days[Math.floor(days.length / 2)], days.at(-1)])) {
    dates.append(element('span', formatAnalyticsDate(day)));
  }
  group.append(area, dates);

  const details = element('details', null, 'analytics-data');
  details.append(element('summary', 'View daily data'));
  const table = element('table');
  table.setAttribute('aria-label', label);
  const headings = element('tr');
  for (const name of ['Date (UTC)', ...series.map(item => item.label)]) {
    const cell = element('th', name);
    cell.scope = 'col';
    headings.append(cell);
  }
  const thead = element('thead');
  thead.append(headings);
  const tbody = element('tbody');
  for (const day of days) {
    const row = element('tr');
    const rowHeader = element('th', formatAnalyticsDate(day));
    rowHeader.scope = 'row';
    row.append(rowHeader, ...series.map(item => element('td', item.format(day[item.key]))));
    tbody.append(row);
  }
  table.append(thead, tbody);
  details.append(table);
  group.append(details);
  return group;
}

function analyticsPath(from, to) {
  return 'analytics?' + new URLSearchParams({ from, to });
}

function renderAnalytics() {
  const section = element('section', null, 'dashboard-analytics');
  const top = element('div', null, 'dashboard-section-head');
  const range = element('div', null, 'laundry-tabs');
  range.setAttribute('aria-label', 'Analytics date range');
  for (const [label, value] of [['7 days', 7], ['30 days', 30], ['Custom', 'custom']]) {
    const control = button(label, () => {
      analyticsDays = value;
      if (value !== 'custom') customAnalytics = undefined;
      const replacement = renderAnalytics();
      section.replaceWith(replacement);
      replacement.querySelector(value === 'custom' ? 'input' : '[aria-pressed="true"]')?.focus();
    }, true);
    control.setAttribute('aria-pressed', String(analyticsDays === value));
    range.append(control);
  }
  top.append(element('h2', 'Earnings and orders'), range);
  const analytics = customAnalytics?.data ?? state.analytics;
  section.append(top);
  if (!analytics?.days?.length) {
    section.append(element('p', 'Analytics are currently unavailable.', 'muted'));
    return section;
  }
  const days = customAnalytics ? analytics.days : analytics.days.slice(analyticsDays === 'custom' ? -7 : -analyticsDays);
  const filters = element('form', null, 'analytics-filters');
  filters.append(field('from', 'From', 'date', days[0].date), field('to', 'To', 'date', days.at(-1).date));
  for (const input of filters.querySelectorAll('input')) input.max = state.analytics.days.at(-1).date;
  const applyRange = element('button', 'Apply dates');
  const feedback = element('p', null, 'analytics-filter-feedback');
  feedback.setAttribute('role', 'status');
  filters.append(applyRange, feedback);
  filters.onsubmit = async event => {
    event.preventDefault();
    const { from, to } = Object.fromEntries(new FormData(filters));
    if (from > to) {
      feedback.textContent = 'From must be on or before To.';
      return;
    }
    applyRange.disabled = true;
    feedback.textContent = '';
    try {
      const data = await api(analyticsPath(from, to));
      if (!section.isConnected) return;
      customAnalytics = { from, to, data };
      const replacement = renderAnalytics();
      section.replaceWith(replacement);
      replacement.querySelector('.analytics-filters button').focus();
    } catch (error) {
      if (section.isConnected) {
        if (error.status === 401) workspaceError(error);
        else feedback.textContent = error.message;
      }
    } finally {
      applyRange.disabled = false;
    }
  };
  if (analyticsDays === 'custom') section.append(filters);
  if (!days.some(day => day.earnings || day.placed || day.pending || day.completed)) {
    section.append(laundryEmpty('No activity in this range',
      'Earnings and orders appear here when your shop starts receiving bookings.', '▥'));
    return section;
  }
  const sum = key => days.reduce((total, day) => total + day[key], 0);
  const earnings = element('section', null, 'card analytics-earnings');
  const totals = element('div', null, 'analytics-totals');
  for (const [label, amount] of [
    ['Earned in this period', sum('earnings')],
    ['Total earned', analytics.lifetimeEarnings],
    ['Payouts pending', state.payouts.filter(item => item.status === 'pending').reduce((total, item) => total + item.amount, 0)]
  ]) {
    const item = element('div');
    item.append(element('span', label, 'muted'), element('strong', money(amount)));
    totals.append(item);
  }
  earnings.append(element('h2', 'Earnings'), totals, dailyChart(days,
    [{ key: 'earnings', label: 'Earnings credited', format: money }], 'Daily earnings credited',
    'No earnings were credited in this period.'));
  const orders = element('section', null, 'card analytics-orders');
  const orderTotals = element('p', sum('placed') + ' placed · ' + sum('completed') + ' completed in this period', 'muted');
  const count = value => value.toLocaleString();
  orders.append(element('h2', 'Orders over time'), orderTotals, dailyChart(days, [
    { key: 'placed', label: 'Placed', format: count },
    { key: 'pending', label: 'Awaiting acceptance at day end', format: count },
    { key: 'completed', label: 'Completed', format: count }
  ], 'Daily orders placed, pending acceptance and completed', 'No order activity in this period.'));
  section.append(earnings, orders);
  return section;
}

function renderDashboard(shop) {
  const hero = element('section', null, 'laundry-dashboard-hero');
  const photo = element('img');
  Object.assign(photo, { src: '/assets/laundora-dash.jpg', alt: 'Laundry team working beside a partner dashboard' });
  const intro = element('div');
  intro.append(element('h2', 'Your shop, connected with Laundora.'),
    element('p', 'Manage incoming orders, keep your storefront current and follow fulfilment from one workspace.', 'muted'));
  hero.append(photo, intro);
  content.append(hero);

  if (!state.orders.length) content.append(element('p', shop.bookable
    ? 'Your workspace is ready. New bookings will appear here.'
    : 'Your workspace is empty for now. Complete your storefront and catalog so Laundora can review your shop.',
  'laundry-notice'));

  const stats = element('div', null, 'laundry-dashboard-stats');
  const inProgress = ['accepted', 'picked up', 'at laundry', 'processing', 'ready', 'out for delivery', 'delivered', 'disputed'];
  stats.append(metric('Pending acceptance', state.orders.filter(order => order.status === 'placed').length),
    metric('In progress', state.orders.filter(order => inProgress.includes(order.status)).length),
    metric('Completed', state.orders.filter(order => order.status === 'completed').length),
    metric('Available earnings', money(state.balance)));
  content.append(stats);
  const reputation = card('Your customer reputation', [
    element('p', shop.reviewCount ? shop.rating.toFixed(1) + ' / 5 · ' + shop.reviewCount + ' ratings'
      : 'New · no reviews yet', 'muted'),
    element('p', 'Ratings are shown on your customer-facing storefront.', 'muted')
  ]);
  reputation.classList.add('laundry-reputation');
  content.append(reputation);

  const dashboard = element('div', null, 'laundry-dashboard-columns');
  const primary = element('div', null, 'laundry-stack');
  primary.append(renderAnalytics(), dashboardOrders(shop));
  const side = element('div', null, 'laundry-stack');
  const ready = element('section', null, 'card');
  ready.append(element('h2', 'Storefront readiness'));
  const checklist = element('ul', null, 'laundry-checklist');
  const items = [
    ['Create account', true],
    ['Add storefront details', Boolean(shop.address && shop.hours), 'Storefront'],
    ['Confirm service catalog', shop.services.some(service => service.offered !== false) && (shop.catalogConfirmed || !shop.setupRequired), 'Catalog'],
    ['Submit for approval', Boolean(shop.approvalSubmittedAt || shop.verified), 'Storefront'],
    ['Approved by Laundora', shop.verified]
  ];
  for (const [label, complete, destination] of items) {
    const text = (complete ? '✓ ' : '○ ') + label;
    const item = destination ? button(text, () => navigate(destination), true) : element('span', text);
    const row = element('li', null, complete ? 'done' : '');
    row.append(item);
    checklist.append(row);
  }
  ready.append(checklist, element('p', items.filter(([, complete]) => complete).length + ' of ' + items.length + ' complete', 'muted'));
  if (!shop.verified) ready.append(element('p', 'A platform operator approves your shop after reviewing its details.', 'laundry-notice'));
  const balances = card('Balances', [
    element('p', 'Available · ' + money(state.balance)),
    element('p', 'Pending · ' + money(state.pendingEarnings || 0)),
    element('p', 'Pilot simulation. Earnings are credited when an order is settled.', 'muted'),
    button('View earnings', () => navigate('Earnings'), true)
  ]);
  side.append(ready, balances);
  dashboard.append(primary, side);
  content.append(dashboard);
}

function settingsForm(title, fields, submitLabel, endpoint, success, onSaved) {
  const form = element('form', null, 'card settings-form');
  const grid = element('div', null, 'settings-fields');
  grid.append(...fields);
  const submit = element('button', submitLabel);
  const footer = element('div', null, 'settings-form-footer');
  footer.append(submit);
  form.append(element('h2', title), grid, footer);
  form.onsubmit = async event => {
    event.preventDefault();
    const key = token;
    const data = Object.fromEntries(new FormData(form));
    submit.disabled = true;
    try {
      const result = await api(endpoint, data, key);
      if (key === token && form.isConnected) {
        onSaved(result, form);
        message(success);
      }
    } catch (error) {
      if (key === token && form.isConnected) workspaceError(error);
    } finally {
      submit.disabled = false;
    }
  };
  return form;
}

function renderSettings(laundry = false) {
  const settings = element('div', null, 'settings-layout');
  const primary = element('div', null, 'settings-column');
  const secondary = element('div', null, 'settings-column');
  const profile = element('div');
  profile.append(element('p', 'Loading account details…', 'muted'));
  primary.append(profile);
  const key = token;
  api('auth/settings', undefined, key).then(account => {
    if (key !== token || !profile.isConnected) return;
    const fields = [
      field('firstName', 'First name', 'text', account.firstName || ''),
      field('lastName', 'Last name', 'text', account.lastName || ''),
      field('phone', 'Phone number', 'tel', account.phone || '')
    ];
    for (const [index, autocomplete, maxLength] of [[0, 'given-name', 80], [1, 'family-name', 80], [2, 'tel', 32]]) {
      Object.assign(fields[index].querySelector('input'), { autocomplete, maxLength });
    }
    const form = settingsForm(laundry ? 'Profile' : 'Contact details', fields, laundry ? 'Save profile' : 'Save contact details', 'auth/settings', 'Contact details saved.', (saved, form) => {
      state.profile.firstName = saved.firstName;
      form.elements.namedItem('phone').value = saved.phone;
    });
    if (laundry) {
      const grid = form.querySelector('.settings-fields');
      const username = field('usernameDisplay', 'Username', 'text', account.username || '');
      const email = field('emailDisplay', 'Email', 'email', account.email || '');
      for (const label of [username, email]) label.querySelector('input').disabled = true;
      email.classList.add('service-wide');
      grid.append(username, email);
      form.insertBefore(element('p', 'Username and email are managed by Laundora.', 'muted'), grid.nextSibling);
      profile.replaceChildren(form);
      return;
    }
    const identity = element('dl', null, 'settings-identity');
    for (const [label, value] of [['Email', account.email], ['Username', account.username]]) {
      if (!value) continue;
      const row = element('div');
      row.append(element('dt', label), element('dd', value));
      identity.append(row);
    }
    form.insertBefore(identity, form.children[1]);
    profile.replaceChildren(form);
  }).catch(error => {
    if (key === token && profile.isConnected) {
      if (error.status === 401) workspaceError(error);
      else profile.replaceChildren(element('p', error.message, 'muted'));
    }
  });

  const credentials = [
    field('currentPassword', 'Current password', 'password'),
    field('password', 'New password', 'password'),
    field('confirmPassword', 'Confirm new password', 'password')
  ];
  for (const [index, label] of credentials.entries()) {
    Object.assign(label.querySelector('input'), { autocomplete: index === 0 ? 'current-password' : 'new-password', maxLength: 128 });
  }
  const security = settingsForm('Change password', credentials, 'Update password', 'auth/change-password',
    'Password updated. Other sessions have been signed out.', (_, form) => {
      form.reset();
      form.elements.namedItem('password').dispatchEvent(new Event('input'));
    });
  if (laundry) {
    security.classList.add('partner-password-form');
    const pw = security.elements.namedItem('password');
    const confirm = security.elements.namedItem('confirmPassword');
    const requirements = [
      ['At least 12 characters', value => value.length >= 12],
      ['An uppercase letter', value => /[A-Z]/.test(value)],
      ['A lowercase letter', value => /[a-z]/.test(value)],
      ['A number', value => /[0-9]/.test(value)],
      ['A special character', value => /[^a-zA-Z0-9\s]/.test(value)]
    ];
    const rules = list(requirements.map(([label]) => label));
    rules.classList.add('partner-password-rules');
    rules.id = 'settings-password-rules';
    pw.setAttribute('aria-describedby', rules.id);
    const update = () => {
      requirements.forEach(([, valid], index) => rules.children[index].toggleAttribute('data-met', valid(pw.value)));
      confirm.setCustomValidity(confirm.value === pw.value ? '' : 'Passwords must match.');
    };
    pw.oninput = update;
    confirm.oninput = update;
    credentials[1].after(rules);
  } else {
    security.insertBefore(element('p', 'Use at least 12 characters, including uppercase and lowercase letters, a number, and a special character.', 'muted'), security.children[1]);
  }
  primary.append(security);

  if (!laundry) {
    renderEmailPreferences(secondary, true);
    secondary.append(card('Session', [
      button('Sign out', () => signOut.click(), true)
    ]));
  }
  if (laundry) {
    const updates = card('Updates', []);
    for (const item of state.notices) {
      const row = element('article', null, 'partner-update');
      row.append(element('strong', item.message), element('p', date(item.at), 'muted'));
      if (!item.read) row.append(element('span', 'New', 'status'));
      updates.append(row);
    }
    if (!state.notices.length) updates.append(element('p', 'No updates yet.', 'muted'));
    if (state.notices.some(item => !item.read)) updates.append(button('Mark all as read', () => apply('readNotices'), true));
    const details = element('div', null, 'laundry-stack');
    details.append(profile);
    renderEmailPreferences(details, true);
    details.append(security);
    const actions = element('div', null, 'partner-actions');
    actions.append(button('Go to storefront', () => navigate('Storefront'), true),
      button('Manage team', () => navigate('Team'), true), button('Sign out', () => signOut.click(), true));
    details.append(actions);
    settings.append(updates, details);
  } else settings.append(primary, secondary);
  content.append(settings);
}

const journeySteps = [
  ['Booking', 'Select services and submit the booking', 'Job opens after acceptance', 'Accept or reject the booking', 'Monitor orders and intervene when needed'],
  ['Customer pickup', 'Share the pickup code at collection', 'Claim, arrive and verify pickup', 'Prepare to receive garments', 'Monitor claims, deadlines and reassignments'],
  ['Laundry fulfilment', 'Track intake and cleaning', 'Verify drop-off with the laundry receiving code', 'Confirm intake, clean and mark ready', 'Review timeline and intake changes'],
  ['Return delivery', 'Track return and share the delivery code', 'Claim, enter the laundry’s collection PIN and verify delivery', 'Share the collection PIN at handover', 'Watch return dispatch and custody'],
  ['Receipt and settlement', 'Confirm receipt or raise an issue', 'View earnings after settlement', 'View credited earnings', 'Resolve disputes and review payouts']
];

function journeyState(order) {
  const job = leg => order.jobs.find(item => item.leg === leg);
  const pickup = job('pickup');
  const delivery = job('delivery');
  switch (order.status) {
    case 'placed': return [0, 'Customer', 'Laundry', 'Accept or reject the booking'];
    case 'accepted':
      if (pickup?.arrivedAt) return [1, 'Customer', 'Rider', 'Verify the customer pickup code'];
      return [1, 'Customer', 'Rider', pickup?.status === 'assigned' ? 'Arrive at the pickup address' : 'Claim the open pickup job'];
    case 'picked up': return [2, 'Pickup rider', 'Rider', 'Verify drop-off at the laundry'];
    case 'at laundry': return [2, 'Laundry', 'Laundry', 'Confirm received quantities'];
    case 'processing': return [2, 'Laundry', 'Laundry', 'Complete cleaning and mark ready'];
    case 'ready':
      if (delivery?.arrivedAt) return [3, 'Laundry', 'Rider', 'Enter the laundry’s collection PIN'];
      return [3, 'Laundry', 'Rider', delivery?.status === 'assigned' ? 'Arrive at the laundry' : 'Claim the open return job'];
    case 'out for delivery': return [3, 'Return rider', 'Rider', 'Verify the delivery code with the customer'];
    case 'delivered': return [4, 'Customer', 'Customer', 'Confirm receipt or report a problem'];
    case 'disputed': return [4, 'Customer', 'Back office', 'Review and resolve the dispute'];
    case 'completed': return [4, 'Customer', 'Back office', 'Fulfilment complete · review settlement'];
    case 'cancelled': case 'rejected': case 'failed pickup':
      return [-1, 'Customer', 'Back office', 'Order closed · check the outcome in Orders'];
    default: return [-1, 'See timeline', 'Back office', 'Review order status'];
  }
}

function journeyLink(role, order) {
  const paths = {
    Customer: '/mobile-customer/index.html',
    Rider: '/mobile-rider/index.html',
    Laundry: '/business',
    'Back office': '/admin'
  };
  const link = element('a', 'Open ' + (role === 'Back office' ? 'back office' : role.toLowerCase()), 'journey-link');
  link.href = paths[role] + (order ? '?order=' + encodeURIComponent(order.id) : '');
  link.target = '_blank';
  link.rel = 'noopener';
  return link;
}

function renderJourney() {
  const orders = [...state.orders].sort((left, right) =>
    Date.parse(right.history[0]?.at || right.pickupAt) - Date.parse(left.history[0]?.at || left.pickupAt));
  const order = orders.find(item => item.id === journeyOrder) ||
    orders.find(item => !['completed', 'cancelled', 'rejected', 'failed pickup'].includes(item.status)) || orders[0];
  const hero = card('One order. Four connected workspaces.', [
    element('p', 'Follow the same booking through customer checkout, rider handovers, laundry fulfilment and back-office review.', 'muted')
  ], 'card journey-hero');
  content.append(hero);
  const live = card('Live order', []);
  let current = -1;
  if (order) {
    const selector = element('select');
    selector.setAttribute('aria-label', 'Select an order');
    for (const item of orders) {
      const option = element('option', item.number + ' · ' + item.shopName);
      option.value = item.id;
      selector.append(option);
    }
    selector.value = order.id;
    selector.onchange = () => {
      journeyOrder = selector.value;
      render();
      content.querySelector('select')?.focus();
    };
    const [index, custody, actor, action] = journeyState(order);
    current = index;
    live.append(selector, element('p', order.status, 'status'),
      element('p', 'Garments with · ' + custody, 'muted'),
      element('strong', 'Next · ' + actor + ' · ' + action), journeyLink(actor, order));
  } else {
    live.append(laundryEmpty('No orders yet', 'Open the customer app and place a booking to begin the journey.'));
    live.append(journeyLink('Customer'));
  }
  content.append(live);

  const roles = ['Customer', 'Rider', 'Laundry', 'Back office'];
  const table = partnerTable(['Stage', ...roles]);
  const body = table.createTBody();
  for (const [index, step] of journeySteps.entries()) {
    const row = body.insertRow();
    if (index === current) row.dataset.current = 'true';
    for (const [column, text] of step.entries()) {
      const cell = column === 0 ? element('th', text) : element('td', text);
      if (column === 0) {
        cell.scope = 'row';
        if (index === current) cell.append(element('small', 'Current stage', 'journey-stage'));
      }
      row.append(cell);
    }
  }
  content.append(card('Cross-app sequence', [table], 'card partner-table-wrap'));
  const surfaces = element('div', null, 'cards journey-surfaces');
  const liveJob = order?.jobs.find(job => ['assigned', 'to laundry', 'in transit'].includes(job.status))
    || order?.jobs.find(job => job.status === 'open');
  const signals = order ? {
    Customer: order.history.at(-1)?.status || order.status,
    Rider: liveJob ? (liveJob.leg === 'pickup' ? 'Pickup' : 'Return') + ' · ' +
      (liveJob.arrivedAt && liveJob.status === 'assigned' ? 'Arrived' : liveJob.status) : 'No active assignment',
    Laundry: order.shopName + ' · ' + order.status,
    'Back office': order.status === 'disputed' ? 'Dispute open' : order.jobs.length + ' delivery legs recorded'
  } : {};
  for (const role of roles) {
    const copy = order && current >= 0 ? journeySteps[current][roles.indexOf(role) + 1] : 'Open the workspace and sign in with the matching account.';
    const details = [element('p', copy, 'muted'), journeyLink(role, order)];
    if (signals[role]) details.unshift(element('p', signals[role], 'status'));
    surfaces.append(card(role, details));
  }
  content.append(surfaces);
  if (order) {
    const timeline = [...order.history].reverse().map(event => date(event.at) + ' · ' + event.status);
    content.append(card('Order timeline', [list(timeline)]));
  }
}

function renderDesignSystem() {
  const colors = element('div', null, 'cards');
  for (const [label, token] of [
    ['Page', '--journey-page'], ['Surface', '--journey-surface'], ['Text', '--journey-text'],
    ['Link', '--journey-link'], ['Primary action', '--journey-action'],
    ['Success', '--journey-success'], ['Warning', '--journey-warning']
  ]) {
    const swatch = element('span', null, 'journey-swatch');
    swatch.style.background = 'var(' + token + ')';
    colors.append(card(label, [swatch, element('code', token)]));
  }
  const table = partnerTable(['Milestone', 'What it means']);
  const body = table.createTBody();
  for (const step of journeySteps) {
    const row = body.insertRow();
    row.insertCell().textContent = step[0];
    row.insertCell().textContent = step[1];
  }
  const disabled = button('Saving…', () => {});
  disabled.disabled = true;
  content.append(card('Colour', [colors]), card('Typography · DM Sans', [
    element('h2', 'Welcome to Laundora'), element('p', 'Order updates use a title, status and next action.', 'muted')
  ]), card('Status vocabulary', [table], 'card partner-table-wrap'), card('Action states', [
    disabled, element('p', 'Saved · the next action is available.', 'laundry-notice'),
    element('p', 'Assignment changed · refresh the queue before trying again.', 'laundry-warning'),
    laundryEmpty('No jobs yet', 'Eligible jobs appear when the laundry accepts a booking.')
  ]), card('Accessibility', [element('p',
    'Use visible focus, text labels alongside colour, and clear empty, loading and error states.', 'muted')]));
}

function renderOperations() {
  const banner = element('section', null, 'laundry-dashboard-hero');
  const photo = element('img');
  Object.assign(photo, { src: '/assets/laundora-dash.jpg', alt: 'Laundry operations workspace' });
  banner.append(photo, card('Manage your marketplace', [element('p',
    'Monitor orders, rider assignments, partners and support from one workspace.', 'muted')]));
  content.append(banner);
  const jobs = state.orders.flatMap(order => order.jobs);
  const open = state.orders.filter(order => !['completed', 'cancelled', 'rejected', 'failed pickup'].includes(order.status));
  const metrics = element('div', null, 'cards');
  const today = new Date().toDateString();
  const placedToday = state.orders.filter(order => new Date(order.history[0]?.at).toDateString() === today);
  metrics.append(metric('Orders today', placedToday.length), metric('Active orders', open.length),
    metric('Unassigned jobs', jobs.filter(job => job.status === 'open').length),
    metric('Open disputes', state.orders.filter(order => order.status === 'disputed').length),
    metric('Pending payouts', state.payouts.filter(payout => payout.status === 'pending').length));
  content.append(metrics);

  const queues = element('div', null, 'operations-queues');
  for (const [title, text, section] of [
    ['Order management', state.orders.length + ' orders across all laundries', 'Orders'],
    ['Live dispatch', state.riders.filter(rider => rider.available && rider.verified).length + ' riders available', 'Dispatch'],
    ['Support and disputes', state.orders.filter(order => order.issues.length).length + ' orders with reported issues', 'Support'],
    ['Partner verification', (state.shops.filter(shop => !shop.verified).length + state.riders.filter(rider => !rider.verified).length) + ' partners requiring review', 'Partners']
  ]) queues.append(card(title, [element('p', text, 'muted'), button('Open ' + section.toLowerCase(), () => navigate(section), true)]));
  content.append(queues);
  const recent = element('div', null, 'orders');
  recent.append(element('h2', 'Recently placed orders'));
  for (const order of state.orders.slice(0, 5)) {
    recent.append(card(order.number + ' · ' + order.shopName, [
      element('p', order.status + ' · ' + money(order.total), 'muted'),
      button('View order', () => navigate('Orders', order.number), true)
    ], 'card operations-list-card'));
  }
  if (!state.orders.length) recent.append(element('p', 'Orders will appear when customers book.', 'muted'));
  const live = card('Live dispatch', []);
  for (const order of state.orders.filter(order => order.jobs.some(job =>
    ['open', 'assigned', 'to laundry', 'in transit'].includes(job.status))).slice(0, 5)) {
    const job = order.jobs.find(task => ['open', 'assigned', 'to laundry', 'in transit'].includes(task.status));
    live.append(button(order.number + ' · ' + job.leg + ' · ' + job.status, () => {
      openDispatchJob(job.id);
    }, true));
  }
  if (live.children.length === 1) live.append(element('p', 'No active jobs.', 'muted'));
  const panels = element('div', null, 'office-split');
  panels.append(recent, live);
  content.append(panels);
}

function openDispatchJob(id) {
  officeSelections.set('Dispatch', id);
  officeFilters.delete('Dispatch');
  navigate('Dispatch');
}

function renderDispatch() {
  const jobs = state.orders.flatMap(order => order.jobs.map(job => ({ order, job })));
  if (state.canCorrectDispatchTimeouts) {
    const plan = state.dispatchPlan || [];
    const panel = card('Assisted assignment', [plan.length
      ? list(plan.map(item => item.number + ' · ' + item.leg + ' → ' + item.riderName))
      : element('p', 'No open jobs match an eligible, available rider.', 'muted')]);
    if (plan.length) panel.append(button('Assign ' + plan.length + ' jobs', () => {
      if (window.confirm('Apply these suggested assignments?')) apply('assistBatch', { plan });
    }));
    content.append(panel);
  }
  officeQueue('Dispatch', jobs, {
    id: task => task.job.id,
    title: ({ order, job }) => order.number + ' · ' + (job.leg === 'pickup' ? 'Pickup' : 'Return'),
    subtitle: ({ order, job }) => order.shopName + ' · ' + (job.status === 'assigned' && job.arrivedAt ? 'Arrived' : job.status),
    keywords: ({ job }) => [job.id, job.rider],
    filters: { All: () => true, Open: ({ job }) => job.status === 'open',
      Assigned: ({ job }) => job.status === 'assigned', 'In custody': ({ job }) => job.status === 'to laundry',
      'Out for delivery': ({ job }) => job.status === 'in transit', Completed: ({ job }) => job.status === 'done',
      Closed: ({ job }) => job.status === 'cancelled', Timeouts: ({ job }) => Boolean(job.timeoutHistory?.length) },
    detail: ({ order, job }) => {
      const rider = state.riders.find(item => item.id === job.rider);
      const text = [job.status, rider?.name || job.rider || 'No rider assigned', 'Pickup ' + date(order.pickupAt)];
      const location = job.location;
      const detail = [element('p', text.join(' · '), 'muted')];
      if (location?.at && !['done', 'cancelled'].includes(job.status)) {
        detail.push(element('p', 'Last location update · ' + date(location.at), 'muted'));
      }
      if (job.trackingStop) detail.push(trackingSummary(order, job));
      if (job.status === 'assigned' && job.arrivalDeadline) {
        const deadline = job.arrivedAt ? job.waitDeadline : job.arrivalDeadline;
        detail.push(element('p', (job.arrivedAt ? 'Handover deadline · ' : 'Arrival deadline · ') + date(deadline), 'muted'));
      }
      for (const incident of job.timeoutHistory || []) {
        const riderName = state.riders.find(item => item.id === incident.rider)?.name || incident.rider;
        detail.push(element('p', riderName + ' · ' + incident.reason + ' · ' + date(incident.at), 'muted'));
        if (incident.correction) detail.push(element('p', 'Correction · ' + incident.correction, 'muted'));
        if (state.canCorrectDispatchTimeouts && !incident.correctedAt) {
          detail.push(button('Correct timeout record', () =>
            ask('Correct timeout record', [['reason', 'Correction']], values =>
              apply('correctTimeout', { id: order.id, job: job.id, timeout: incident.id, ...values })), true));
        }
      }
      if (job.collectedAt) detail.push(element('p', 'Collected from laundry · ' + date(job.collectedAt), 'muted'));
      if (job.proof) detail.push(element('p', job.proof));
      const actions = element('div', null, 'actions');
      actions.append(button('Open order', () => navigate('Orders', order.number), true));
      if (job.status === 'assigned') actions.append(button('Release assignment', () =>
        ask('Release assignment', [['reason', 'Reason']], values => apply('releaseJob', { id: order.id, job: job.id, ...values })), true));
      if (job.status === 'open') {
        const available = state.riders.filter(item => item.verified && item.available &&
          (!order.serviceArea || item.serviceArea?.toLowerCase() === order.serviceArea.toLowerCase()) &&
          !(job.timeoutHistory || []).some(incident => incident.rider === item.id && !incident.correctedAt));
        if (available.length) {
          const choice = element('select');
          choice.setAttribute('aria-label', 'Rider for ' + order.number + ' ' + job.leg);
          for (const item of available) {
            const option = element('option', item.name);
            option.value = item.id;
            choice.append(option);
          }
          actions.append(choice, button('Assign rider', () => ask('Assign rider', [['reason', 'Reason']], values =>
            apply('assign', { id: order.id, job: job.id, rider: choice.value, ...values }))));
        } else detail.push(element('p', 'No verified riders are online.', 'muted'));
      }
      if (job.status === 'open' && state.canCorrectDispatchTimeouts) actions.append(button('Assign available rider', () => {
        if (window.confirm('Assign this job to an eligible online rider who is free?')) apply('assistDispatch', { id: order.id, job: job.id });
      }, true));
      if (['to laundry', 'in transit'].includes(job.status)) actions.append(button('Escalate custody concern', () =>
        ask('Escalate custody concern', [['reason', 'Reason']], values =>
          apply('escalateCustody', { id: order.id, job: job.id, ...values })), true));
      return card(order.number + ' · ' + job.leg + ' · ' + order.shopName, [...detail, actions]);
    }
  });
}

function renderSupport() {
  const cases = state.orders.filter(order => order.status === 'disputed' || order.issues.length || order.supportNotes?.length);
  const open = order => !['completed', 'cancelled', 'rejected', 'failed pickup'].includes(order.status) &&
    order.issues.some(issue => !issue.resolvedAt);
  officeQueue('Support', cases, {
    id: order => order.id, title: order => order.number + ' · ' + order.shopName,
    subtitle: order => order.status === 'disputed' ? 'Dispute' : open(order) ? 'Open issue' : 'Case history',
    keywords: order => [order.customer, ...order.issues.map(issue => issue.reason)],
    filters: { All: () => true, Issues: order => open(order) && order.status !== 'disputed',
      Disputes: order => order.status === 'disputed', Resolved: order => !open(order) && order.status !== 'disputed' },
    detail: order => orderCard(order, true)
  });
}

const actorLabels = {
  customer: 'Customer', business: 'Laundry owner', staff: 'Laundry staff', rider: 'Rider', admin: 'Platform staff'
};

function renderDirectory() {
  const invite = card('Platform staff access', [
    element('p', 'Invites grant access to marketplace operations and expire after 24 hours.', 'muted')
  ]);
  const key = token;
  invite.append(button('Create staff invite', () => ask('Invite platform staff', [['email', 'Staff email', 'email']], async values => {
    try {
      const { code } = await api('auth/staff-invites', values, key);
      if (key !== token || !invite.isConnected) return;
      const input = element('input');
      input.readOnly = true;
      input.value = code;
      input.setAttribute('aria-label', 'Platform staff invitation code');
      invite.append(element('p', 'Share this code and the staff registration link with the invitee.'), input,
        entryLink('Staff registration', '/admin#join'));
      input.select();
    } catch (error) {
      if (key === token && invite.isConnected) workspaceError(error);
    }
  })));
  const directory = element('section', null, 'card');
  directory.append(element('h2', 'Marketplace accounts'));
  const filters = element('div', null, 'operations-directory-filters');
  const search = field('search', 'Search accounts', 'search');
  const query = search.querySelector('input');
  query.required = false;
  const role = element('label', 'Account type', 'field');
  const select = element('select');
  for (const [value, text] of [['all', 'All account types'], ...Object.entries(actorLabels)]) {
    const option = element('option', text);
    option.value = value;
    select.append(option);
  }
  role.append(select);
  filters.append(search, role);
  const results = element('div', null, 'operations-directory-results');
  results.append(element('p', 'Loading accounts…', 'muted'));
  directory.append(filters, results);
  content.append(invite, directory);
  api('admin/directory', undefined, key).then(accounts => {
    if (key !== token || !results.isConnected) return;
    const fill = () => {
      const keyword = query.value.trim().toLowerCase();
      const matches = accounts.filter(account => (select.value === 'all' || account.role === select.value) &&
        [account.name, account.email, account.phone, account.id].some(value => value?.toLowerCase().includes(keyword)));
      results.replaceChildren();
      for (const account of matches) {
        const row = element('div', null, 'operations-account-row');
        const identity = element('div');
        const shop = state.shops.find(item => item.id === account.tenant);
        identity.append(element('strong', account.name || account.email), element('p',
          [actorLabels[account.role], shop?.name, account.email, account.phone].filter(Boolean).join(' · '), 'muted'));
        row.append(identity, element('span', account.disabled ? 'Access suspended' : 'Active', 'status' + (account.disabled ? ' alert' : '')));
        if (account.id !== 'admin' && account.id !== state.profile.id) {
          row.append(button(account.disabled ? 'Restore access' : 'Suspend access', () =>
            ask(account.disabled ? 'Restore account access' : 'Suspend account access', [['reason', 'Reason']], async values => {
              try {
                await api('admin/account-status', { id: account.id, disabled: !account.disabled, ...values }, key);
                if (key !== token || !results.isConnected) return;
                account.disabled = !account.disabled;
                fill();
                message('Account status updated.');
              } catch (error) {
                if (key === token && results.isConnected) workspaceError(error);
              }
            }), true));
        }
        if (account.role !== 'admin') row.append(button('View orders', () => navigate('Orders', account.role === 'business' ? account.tenant : account.id), true));
        results.append(row);
      }
      if (!matches.length) results.append(element('p', 'No matching accounts.', 'muted'));
    };
    query.oninput = fill;
    select.onchange = fill;
    fill();
  }).catch(error => {
    if (key === token && results.isConnected) {
      if (error.status === 401) workspaceError(error);
      else results.replaceChildren(element('p', error.message, 'muted'));
    }
  });
}

function renderAudit() {
  const history = element('section', null, 'card');
  const filter = field('auditSearch', 'Filter by action, actor, or reference', 'search');
  const input = filter.querySelector('input');
  input.required = false;
  const table = element('div', null, 'operations-audit-results');
  const entries = [...state.audit].reverse();
  const fill = () => {
    const query = input.value.trim().toLowerCase();
    const matches = entries.filter(item => [item.action, item.actor, item.reference, item.reason]
      .join(' ').toLowerCase().includes(query));
    table.replaceChildren();
    for (const item of matches.slice(0, 100)) {
      const row = element('div', null, 'operations-account-row');
      const text = element('div');
      text.append(element('strong', item.action), element('p',
        'Actor ' + item.actor + ' · Reference ' + item.reference + (item.reason ? ' · ' + item.reason : ''), 'muted'));
      row.append(text, element('time', date(item.at), 'muted'));
      row.lastElementChild.dateTime = item.at;
      table.append(row);
    }
    if (!matches.length) table.append(element('p', 'No matching activity.', 'muted'));
    if (matches.length > 100) table.append(element('p', 'Showing the 100 most recent matches.', 'muted'));
  };
  input.oninput = fill;
  fill();
  history.append(element('h2', 'Audit history'), filter, table, button('Export audit CSV', () => {
    const csvValue = value => {
      const text = String(value ?? '');
      const safe = /^[\s]*[=+@-]/.test(text) ? "'" + text : text;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const columns = ['at', 'actor', 'action', 'reference', 'reason'];
    const csv = [columns.map(csvValue).join(','), ...entries.map(entry =>
      columns.map(column => csvValue(entry[column])).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = element('a');
    Object.assign(link, { href: url, download: 'laundora-audit.csv' });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, true));
  const updates = card('Operational updates', []);
  for (const notice of state.notices || []) {
    const row = element('article', null, 'partner-update');
    row.append(element('strong', notice.message), element('p', date(notice.at), 'muted'));
    const order = state.orders.find(item => item.id === notice.reference);
    if (order) row.append(button('Open order', () => navigate('Orders', order.number), true));
    if (!notice.read) row.append(element('span', 'New', 'status'));
    updates.append(row);
  }
  if (!state.notices?.length) updates.append(element('p', 'No updates yet.', 'muted'));
  if (state.notices?.some(notice => !notice.read)) updates.append(button('Mark all as read', () => apply('readNotices'), true));
  const layout = element('div', null, 'office-split');
  layout.append(updates, history);
  content.append(layout);
}

function renderPerformance(riderView) {
  const jobs = state.orders.flatMap(order => order.jobs);
  const riders = state.riders.map(rider => {
    const assigned = jobs.filter(job => job.rider === rider.id);
    const incidents = jobs.flatMap(job => job.timeoutHistory || []).filter(incident => incident.rider === rider.id);
    const ratings = state.orders.filter(order => order.review &&
      order.jobs.some(job => job.rider === rider.id && job.leg === 'delivery' && job.status === 'done'))
      .map(order => order.review.rider);
    return {
      id: rider.id, name: rider.name, status: (rider.verified ? 'Verified' : 'Unverified') + ' · ' + (rider.available ? 'Online' : 'Offline'),
      values: [assigned.filter(job => job.status === 'done').length,
        assigned.filter(job => ['assigned', 'to laundry', 'in transit'].includes(job.status)).length,
        incidents.filter(item => !item.correctedAt).length, incidents.filter(item => item.correctedAt).length,
        ratings.length ? (ratings.reduce((sum, score) => sum + score, 0) / ratings.length).toFixed(1) + ' / 5' : '—']
    };
  });
  const shops = state.shops.map(shop => {
    const orders = state.orders.filter(order => order.shop === shop.id);
    return {
      id: shop.id, name: shop.name, status: shop.verified ? 'Approved' : 'Unverified',
      values: [orders.length, orders.filter(order => order.status === 'completed').length,
        orders.filter(order => order.status === 'disputed').length,
        orders.filter(order => ['cancelled', 'rejected', 'failed pickup'].includes(order.status)).length,
        shop.reviewCount ? shop.rating.toFixed(1) + ' / 5' : '—']
    };
  });
  const columns = riderView ? ['Completed legs', 'Active assignments', 'Timeouts', 'Corrections', 'Return rider rating']
    : ['Orders', 'Completed', 'Disputes', 'Cancelled or failed', 'Rating'];
  const records = riderView ? riders : shops;
  const summary = element('div', null, 'cards');
  for (const [index, label] of columns.slice(0, 4).entries()) {
    summary.append(metric(label, records.reduce((sum, record) => sum + record.values[index], 0)));
  }
  content.append(summary);
  officeQueue(riderView ? 'Rider performance' : 'Laundry performance', records, {
    id: item => item.id, title: item => item.name, subtitle: item => item.status,
    detail: item => card(item.name, [
      element('p', item.status, 'muted'),
      ...columns.map((label, index) => {
        const row = element('div', null, 'laundry-value-row');
        row.append(element('span', label, 'muted'), element('strong', item.values[index]));
        return row;
      }),
      button('View orders', () => navigate('Orders', item.id), true)
    ])
  });
}

function render() {
  const admin = state.profile.role === 'admin';
  const shop = state.shops.find(item => item.id === state.profile.tenant);
  nav.replaceChildren(...sections[state.profile.role].map(section => {
    const item = button(section, () => navigate(section));
    const icon = element('span', sectionIcons[section], 'workspace-nav-icon');
    icon.setAttribute('aria-hidden', 'true');
    const name = !admin && section === 'Settings' ? 'Updates and settings'
      : admin && section === 'Audit' ? 'Updates and audit' : section;
    item.replaceChildren(icon, element('span', name));
    if (section === tab) item.setAttribute('aria-current', 'page');
    return item;
  }));
  workspace.classList.toggle('laundry-workspace', !admin);
  document.body.classList.toggle('laundry-console', !admin);
  document.body.classList.toggle('office-console', admin);
  const brand = workspace.querySelector('.workspace-brand');
  if (!admin) {
    const logo = element('img');
    Object.assign(logo, { src: '/assets/laundora-logo.png', alt: '', width: 22, height: 26 });
    brand.replaceChildren(logo, element('span', 'Laundora · Laundry'));
  }
  const identity = document.querySelector('#laundry-identity');
  identity.hidden = admin;
  if (!admin) identity.replaceChildren(
    element('p', state.profile.firstName || state.profile.name || '', 'muted'),
    element('p', (state.profile.role === 'business' ? 'Owner' : 'Staff') + (shop ? ' · ' + shop.name : ''), 'muted')
  );
  const top = element('div', null, 'order-head');
  const pageActions = element('div', null, 'workspace-page-actions');
  if (tab === 'Dashboard') {
    pageActions.append(element('span', new Intl.DateTimeFormat(undefined, { dateStyle: 'full' }).format(new Date()), 'muted'));
  }
  pageActions.append(button('Refresh', refresh, true));
  const firstName = state.profile.firstName;
  const title = tab === 'Dashboard' ? (firstName ? 'Welcome, ' + firstName : 'Welcome') : tab;
  if (!admin) {
    const heading = element('div');
    heading.append(element('p', tab === 'Dashboard' ? shop?.name : tab, 'partner-kicker'),
      element('h1', { Storefront: 'Your storefront', Catalog: 'Services and prices', Settings: 'Updates and settings' }[tab] || title));
    const copy = {
      Dashboard: shop?.bookable ? 'Manage your storefront and incoming orders.' : 'Finish setup to start receiving bookings.',
      Storefront: 'The details customers use to find and book you.',
      Orders: 'New and actionable orders come first.',
      Catalog: 'Each price is for one unit, such as a shirt, a pair or a kilo.',
      Earnings: 'Pilot simulation. Amounts are sample figures.',
      Team: 'Invite staff to work on your shop’s orders.'
    }[tab];
    if (copy) heading.append(element('p', copy, 'muted'));
    top.append(heading);
    if (tab === 'Dashboard' && !shop?.bookable) {
      const setup = button('Continue setup', () => navigate('Storefront'));
      setup.classList.add('laundry-setup-action');
      top.append(setup);
    }
    if (tab === 'Catalog') top.append(button('+ Add service', () => editCatalogService()));
    if (tab === 'Earnings') {
      const payout = button('Request payout of ' + money(state.balance), () => {
        if (window.confirm('Request a simulated payout of ' + money(state.balance) + '?')) apply('withdraw');
      });
      payout.disabled = state.balance <= 0;
      payout.classList.add('laundry-setup-action');
      top.append(payout);
    }
  } else {
    const heading = element('div');
    heading.append(element('h1', tab === 'Audit' ? 'Updates and audit' : title));
    top.append(heading, pageActions);
    brand.textContent = 'Workspace';
    brand.setAttribute('aria-label', 'Laundora home');
  }
  header.replaceChildren(top);
  content.replaceChildren();
  switch (tab) {
    case 'Dashboard': renderDashboard(shop); break;
    case 'Overview': renderOperations(); break;
    case 'Live journey': renderJourney(); break;
    case 'Design system': renderDesignSystem(); break;
    case 'Dispatch': renderDispatch(); break;
    case 'Support': renderSupport(); break;
    case 'Accounts': renderDirectory(); break;
    case 'Orders': renderOrders(admin); break;
    case 'Storefront': renderStorefront(shop); break;
    case 'Catalog': renderCatalog(shop); break;
    case 'Settings': renderSettings(!admin); break;
    case 'Partners': renderPartners(); break;
    case 'Team': renderLaundryTeam(); break;
    case 'Earnings': renderLaundryEarnings(); break;
    case 'Finance': renderFinance(); break;
    case 'Updates':
      content.append(card('Recent updates', [
        state.notices.length ? list(state.notices.map(item => (item.read ? '' : 'New · ') + item.message + ' · ' + date(item.at))) : element('p', 'No updates yet.'),
        button('Mark all as read', () => apply('readNotices'), true),
      ]));
      renderEmailPreferences();
      break;
    case 'Audit': renderAudit(); break;
    case 'Rider performance': renderPerformance(true); break;
    case 'Laundry performance': renderPerformance(false); break;
  }
}
function showEntryError(text, error = true) {
  entryFeedback.textContent = text;
  entryFeedback.hidden = !text;
  entryFeedback.toggleAttribute('data-error', error && Boolean(text));
}
function entryLink(label, hash) {
  const item = element('a', label);
  item.href = hash;
  return item;
}

function entryPrompt(text, label, hash) {
  const prompt = element('span', text + ' ');
  prompt.append(entryLink(label, hash));
  return prompt;
}

function renderPasswordReset() {
  entry.classList.remove('entry-signup');
  document.querySelector('#entry-title').textContent = 'Forgot Password';
  entryLinks.classList.remove('entry-links-split');
  entryLinks.replaceChildren(entryLink('Back to sign in', '#login'));

  function step(confirming, address = '') {
    const emailField = field('email', 'Account email', 'email', address);
    emailField.querySelector('input').autocomplete = 'email';
    const fields = [emailField];
    if (confirming) {
      const code = field('code', 'Reset code');
      code.querySelector('input').autocomplete = 'one-time-code';
      const password = field('password', 'New password', 'password');
      password.querySelector('input').autocomplete = 'new-password';
      fields.push(code, password);
    }
    const submit = element('button', confirming ? 'Reset password' : 'Send reset code');
    entryForm.replaceChildren(...fields, submit);
    entryForm.onsubmit = async event => {
      event.preventDefault();
      const current = ++revision;
      const values = Object.fromEntries(new FormData(entryForm));
      submit.disabled = true;
      showEntryError('');
      try {
        await api('auth/password-reset/' + (confirming ? 'confirm' : 'request'), values);
        if (current !== revision) return;
        if (confirming) {
          history.replaceState(null, '', '#login');
          renderEntry();
          showEntryError('Password reset. Sign in with your new password.', false);
        } else {
          step(true, values.email);
          showEntryError('If an account exists for this email, a reset code has been queued.', false);
        }
      } catch (error) {
        if (current === revision) showEntryError(error.status === 404
          ? 'Password recovery is unavailable until email delivery is configured.'
          : error.message);
      } finally {
        submit.disabled = false;
      }
    };
  }

  step(false);
}

function renderEntry() {
  if (location.hash === '#forgot-password') {
    renderPasswordReset();
    return;
  }
  const mode = !adminRoute && (atRegistration() || location.hash === '#signup') ? 'signup' : location.hash === '#join' ? 'join' : 'login';
  const creating = mode !== 'login';
  const signup = mode === 'signup';
  entry.classList.toggle('entry-signup', signup);
  const setup = document.querySelector('#signup-setup');
  setup.hidden = !signup;
  entry.querySelector('.entry-brand, .office-brand-banner').hidden = signup;
  document.querySelector('#entry-title').textContent = signup ? 'Laundry partner setup' : creating ? (adminRoute ? 'Join platform operations' : 'Join a laundry team') : (adminRoute ? 'Laundora back office' : 'Welcome back');

  const fields = [
    ...(signup ? [
      ['name', 'Laundry name *'], ['address', 'Laundry address *'],
      ['firstName', 'Owner first name *'], ['lastName', 'Owner last name *'], ['phone', 'Phone *', 'tel'],
    ] : creating ? [['name', 'Display name'], ['invite', 'Invitation code']] : []),
    ...(creating ? [['email', 'Email', 'email']] : []),
    ['username', creating ? 'Username' : 'Email or username'],
    ['password', 'Password', 'password']
  ].map(args => field(...args));
  const username = fields.at(-2).querySelector('input');
  const password = fields.at(-1).querySelector('input');
  username.autocomplete = 'username';
  username.autocapitalize = 'none';
  username.spellcheck = false;
  username.maxLength = creating ? 32 : 254;
  username.placeholder = creating ? 'Enter your username' : 'Enter your email or username';
  if (creating) {
    username.pattern = '[A-Za-z0-9][A-Za-z0-9._\\-]{2,31}';
    username.title = '3–32 letters, numbers, dots, underscores or hyphens. Start with a letter or number.';
    const email = fields.at(-3).querySelector('input');
    email.autocomplete = 'email';
    email.maxLength = 254;
  }
  password.autocomplete = creating ? 'new-password' : 'current-password';
  password.maxLength = 128;
  password.placeholder = 'Enter your password';
  if (signup) {
    for (const label of fields.slice(-3)) label.firstChild.appendData(' *');
    for (const [name, autocomplete, maxLength] of [
      ['firstName', 'given-name', 80], ['lastName', 'family-name', 80], ['phone', 'tel', 32]
    ]) {
      const input = fields.find(label => label.querySelector('input').name === name).querySelector('input');
      Object.assign(input, { autocomplete, maxLength });
    }
    const [name, address, first, last, phone, email, login, secret] = fields;
    for (const wide of [name, address, email]) wide.classList.add('signup-wide');
    address.querySelector('input').placeholder = 'Street, district';
    fields.splice(0, fields.length, name, address, first, last, phone, login, email, secret);
    const confirmationLabel = field('confirmPassword', 'Confirm password *', 'password');
    const confirmation = confirmationLabel.querySelector('input');
    confirmation.autocomplete = 'new-password';
    confirmation.maxLength = 128;

    const requirements = [
      ['At least 12 characters', value => value.length >= 12],
      ['Uppercase letter', value => /[A-Z]/.test(value)],
      ['Lowercase letter', value => /[a-z]/.test(value)],
      ['Number', value => /[0-9]/.test(value)],
      ['Special character', value => /[!-\/:-@\[-`{-~]/.test(value)]
    ];
    const rules = element('div', null, 'password-rules');
    rules.id = 'signup-password-rules';
    const checklist = element('ul');
    const items = requirements.map(([label]) => element('li', label));
    const matchRule = element('li', 'Passwords match');
    checklist.append(...items, matchRule);
    rules.append(element('span', 'Password requirements'), checklist);
    password.setAttribute('aria-describedby', rules.id);

    const validatePasswords = () => {
      const matches = requirements.map(([, test]) => test(password.value));
      items.forEach((item, index) => {
        item.toggleAttribute('data-met', matches[index]);
        item.textContent = requirements[index][0] + (matches[index] ? ' ✓' : '');
      });
      password.setCustomValidity(matches.every(Boolean) ? '' : 'Meet all password requirements.');
      const same = confirmation.value === password.value;
      matchRule.toggleAttribute('data-met', same && confirmation.value.length > 0);
      confirmation.setCustomValidity(same ? '' : 'Passwords must match.');
    };
    password.addEventListener('input', validatePasswords);
    confirmation.addEventListener('input', validatePasswords);
    const credentials = element('div', null, 'signup-credentials signup-wide');
    const inputs = element('div', null, 'signup-credential-fields');
    inputs.append(fields.pop(), confirmationLabel);
    credentials.append(inputs, rules);
    fields.push(credentials);
  }
  if (adminRoute && creating) {
    const confirmation = field('confirmPassword', 'Confirm password', 'password');
    confirmation.querySelector('input').autocomplete = 'new-password';
    fields.push(confirmation, element('p', 'Use at least 12 characters, with uppercase and lowercase letters, a number, and a special character.', 'muted'));
  }
  const submit = element('button', signup ? 'Create account' : creating ? 'Join team' : 'Sign in');
  entryForm.replaceChildren(...fields, submit);
  entryLinks.classList.toggle('entry-links-split', !creating);
  entryLinks.replaceChildren(...(creating
    ? [entryPrompt('Already have an account?', 'Sign in', signup ? '/business' : '#login')]
    : [adminRoute ? entryLink('Redeem staff invite', '#join') : entryPrompt('New laundry?', 'Sign up', registrationPath),
      entryLink('Forgot Password', '#forgot-password')]));
  entryForm.onsubmit = async event => {
    event.preventDefault();
    const current = ++revision;
    const values = Object.fromEntries(new FormData(entryForm));
    if (values.confirmPassword !== undefined && values.confirmPassword !== values.password) {
      showEntryError('Passwords must match.');
      return;
    }
    submit.disabled = true;
    showEntryError('');
    let key;
    try {
      const session = await api(creating ? 'auth/register' : 'auth/login', creating
        ? { ...values, role: signup ? 'business' : adminRoute ? 'admin' : 'staff' }
        : { ...values, ...(adminRoute ? { expectedRole: 'admin' } : {}) });
      key = session.token;
      if (adminRoute && session.profile.role !== 'admin') throw new Error('Use a platform staff account to sign in here.');
      if (!Object.hasOwn(sections, session.profile.role)) {
        throw new Error('Use the mobile app for customer and rider accounts.');
      }
      const data = await api('workspace', undefined, key);
      if (current === revision) {
        history.replaceState(null, '', location.pathname + location.search);
        password.value = '';
        openWorkspace(key, data);
      } else {
        await api('auth/logout', {}, key);
      }
    } catch (error) {
      if (key) api('auth/logout', {}, key).catch(() => {});
      if (current === revision) showEntryError(error.message);
    } finally {
      submit.disabled = false;
    }
  };
}
window.addEventListener('hashchange', () => {
  if (token) return;
  revision++;
  showEntryError('');
  renderEntry();
});
signOut.onclick = async () => {
  const key = token;
  clearWorkspace();
  history.replaceState(null, '', location.pathname + location.search);
  showEntryError('');
  renderEntry();
  try {
    await api('auth/logout', {}, key);
  } catch (error) {
    showEntryError(error.message);
  }
};
renderEntry();
const savedToken = sessionStorage.getItem(sessionKey);
if (savedToken && location.hash !== '#join') {
  const current = ++revision;
  api('workspace', undefined, savedToken).then(data => {
    if (current === revision) openWorkspace(savedToken, data);
  }).catch(error => {
    if (current !== revision) return;
    clearWorkspace();
    renderEntry();
    if (error.status !== 401) showEntryError(error.message);
  });
}


let workspacePollInFlight = false;
let nextWorkspacePoll = 0;
let workspacePollFailures = 0;

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) nextWorkspacePoll = 0;
});

setInterval(async () => {
  if (!token || activeActions || workspacePollInFlight || Date.now() < nextWorkspacePoll ||
      document.hidden || prompt.open || !['Dashboard', 'Overview', 'Live journey', 'Orders', 'Dispatch', 'Support'].includes(tab)) return;
  if (document.activeElement?.matches('input, select, textarea')) return;
  const current = revision;
  const section = tab;
  const live = ['Live journey', 'Dispatch', 'Orders'].includes(section);
  workspacePollInFlight = true;
  try {
    const next = await api('workspace');
    workspacePollFailures = 0;
    if (current !== revision || tab !== section || prompt.open) return;
    for (const status of content.querySelectorAll('[data-rider-location-at]')) {
      const updated = trackingLocationText(status.dataset.riderLocationAt);
      if (status.textContent !== updated) status.textContent = updated;
    }
    if (JSON.stringify(next.orders) === JSON.stringify(state.orders) &&
        JSON.stringify(next.shops) === JSON.stringify(state.shops) &&
        JSON.stringify(next.riders) === JSON.stringify(state.riders) && next.balance === state.balance) return;
    const expanded = new Set([...content.querySelectorAll('[data-order-id] details[open]')]
      .map(detail => detail.closest('[data-order-id]').dataset.orderId));
    state = next;
    render();
    for (const card of content.querySelectorAll('[data-order-id]')) {
      if (expanded.has(card.dataset.orderId)) card.querySelector('details').open = true;
    }
  } catch (error) {
    workspacePollFailures = Math.min(workspacePollFailures + 1, 4);
    if (current === revision && error.status === 401) workspaceError(error);
  } finally {
    workspacePollInFlight = false;
    nextWorkspacePoll = Date.now() + (workspacePollFailures
      ? Math.min(120000, 8000 * 2 ** workspacePollFailures)
      : live ? 12000 : 45000);
  }
}, 4000);
