const replay = [
  ['Order placed', 'Booking sent', 'Waiting for acceptance', 'Accept the booking', 'Order enters the queue'],
  ['Pickup open', 'Waiting for a rider', 'Claim the pickup', 'Pickup job opened', 'Dispatch shows an open job'],
  ['Pickup assigned', 'Pickup rider assigned', 'Arrive at the customer', 'Waiting for collection', 'Arrival deadline is active'],
  ['Picked up', 'Pickup code verified', 'Enter the laundry receiving code at drop-off', 'Prepare to receive the order', 'Pickup appears in the timeline'],
  ['At laundry', 'Garments received', 'Pickup leg complete', 'Confirm intake and mark ready after cleaning', 'Custody is with the shop'],
  ['Return open', 'Laundry ready', 'Claim the return', 'Keep garments until collection', 'Dispatch shows a new return job'],
  ['Return assigned', 'Return rider assigned', 'Enter the laundry’s collection PIN at handover', 'Share the collection PIN with the rider', 'Arrival deadline is active'],
  ['Out for delivery', 'Track the return', 'Enter the customer’s delivery code', 'Return collection recorded', 'Return rider has custody'],
  ['Delivered', 'Check the garments and confirm receipt', 'Return leg complete', 'Waiting for receipt confirmation', 'Review an issue if reported'],
  ['Completed', 'Receipt confirmed', 'Settlement credited', 'Settlement credited', 'Review simulated payouts']
];
const actors = ['Customer', 'Rider', 'Laundry', 'Back office'];
const status = document.querySelector('#replay-status');
const roles = document.querySelector('#replay-roles');
const next = document.querySelector('#replay-next');
const advance = document.querySelector('#replay-clock');
let step = 0;
let minutes = 0;
let detail = '';

function renderReplay() {
  const [title, ...messages] = replay[step];
  status.textContent = 'Practice clock +' + minutes + ' min · ' + title + (detail ? ' · ' + detail : '');
  roles.replaceChildren(...actors.map((actor, index) => {
    const card = document.createElement('div');
    const name = document.createElement('dt');
    const description = document.createElement('dd');
    name.textContent = actor;
    description.textContent = messages[index];
    card.append(name, description);
    return card;
  }));
  next.disabled = step === replay.length - 1;
  advance.disabled = step !== 2 && step !== 6;
  advance.textContent = detail.startsWith('Arrival warning') ? 'Advance 5 minutes' : 'Advance 15 minutes';
}

next.onclick = () => { step++; detail = ''; renderReplay(); };
advance.onclick = () => {
  if (!detail.startsWith('Arrival warning')) {
    minutes += 15;
    detail = 'Arrival warning: five minutes left';
  } else {
    minutes += 5;
    step--;
    detail = 'Assignment released. Another eligible rider can claim the job.';
  }
  renderReplay();
};
document.querySelector('#replay-reset').onclick = () => { step = minutes = 0; detail = ''; renderReplay(); };
renderReplay();
