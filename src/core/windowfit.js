'use strict';
// How tall the widget window should be. Pure, so it can be tested without Electron.
//
// requested: the height the page asks for (its content plus the card's margin)
// area:      the work area of the screen the widget is on ({ y, height })
// top:       the window's top edge
// Returns a whole number between 48 and the space left below the window
// (never less than 200, so a widget dragged near the bottom stays usable),
// and never more than 900.
function fitHeight(requested, area, top) {
  const room = Math.max(200, area.y + area.height - top - 8);
  const want = Math.round(Number(requested) || 0);
  return Math.max(48, Math.min(900, room, want));
}

module.exports = { fitHeight };
