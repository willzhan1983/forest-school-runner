// A horizontal drag stays steering until release; vertical gestures fire once.
export function reduceGesture(state, type, pointer) {
  if (type === 'down') {
    if (state || pointer.isPrimary === false) return { state, action: null };
    return { state: { id: pointer.pointerId, x: pointer.clientX, y: pointer.clientY, used: false }, action: null };
  }
  if (!state || state.id !== pointer.pointerId) return { state, action: null };
  if (type === 'cancel') return { state: null, action: null };
  const dx = pointer.clientX - state.x, dy = pointer.clientY - state.y;
  const horizontal = state.steering || Math.abs(dx) > Math.abs(dy);
  const threshold = state.steering ? 72 : 28;
  let action = null, steps = 1, next = state;
  if (!state.used && horizontal && Math.abs(dx) >= threshold) {
    steps = Math.min(2, 1 + Math.floor((Math.abs(dx) - threshold) / 72));
    action = dx > 0 ? 'right' : 'left';
    const travel = threshold + (steps - 1) * 72;
    next = { ...state, x: steps === 2 ? pointer.clientX : state.x + Math.sign(dx) * travel, steering: true };
  } else if (!state.used && !state.steering) {
    if (!horizontal && Math.abs(dy) >= 28) action = dy > 0 ? 'slide' : 'jump';
    else if (type === 'up') action = 'jump';
    if (action) next = { ...state, used: true };
  }
  return { state: type === 'up' ? null : next, action, steps };
}
