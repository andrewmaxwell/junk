// Text and buttons on a canvas.
export const DARK_BLUE = '#264a80';
export const ORANGE = '#ffbb00';

// so probably no keyboard
export const TOUCH = matchMedia('(pointer: coarse)').matches;

// How far off a click can be. Fingers are bigger than buttons, especially on a phone.
const REACH = TOUCH ? 35 : 0;

const FONT = 'Futura, Jost, "Century Gothic", "Trebuchet MS", sans-serif';

export class Ui {
  constructor(ctx) {
    this.ctx = ctx;
    this.pointer = {x: -1, y: -1};
    this.buttons = []; // the ones drawn this frame, which are the ones that can be clicked
  }

  startFrame() {
    this.buttons = [];
  }

  setFont(size) {
    this.ctx.font = `${size}px ${FONT}`;
  }

  width(text) {
    return this.ctx.measureText(text).width;
  }

  lineHeight() {
    const {fontBoundingBoxAscent, fontBoundingBoxDescent} =
      this.ctx.measureText('');
    return fontBoundingBoxAscent + fontBoundingBoxDescent;
  }

  text(text, x, y, color, maxWidth) {
    this.ctx.fillStyle = color;
    this.ctx.fillText(text, x, y, maxWidth);
  }

  centered(text, x, y, color) {
    this.text(text, x - this.width(text) / 2, y, color);
  }

  // Stands out against anything, and stays between the left and right edges.
  outlined(text, x, y, right) {
    const width = this.width(text);
    const left = Math.min(right - width - 5, Math.max(5, x - width / 2));
    this.ctx.strokeStyle = DARK_BLUE;
    this.ctx.lineWidth = 5;
    this.ctx.lineJoin = 'round';
    this.ctx.strokeText(text, left, y);
    this.text(text, left, y, 'white');
  }

  // Breaks lines at the first space past minWidth. Returns where the next line would go.
  paragraph(text, x, y, minWidth, color) {
    let line = '';
    for (const word of text.split(' ')) {
      if (this.width(line) >= minWidth) {
        this.centered(line, x, y, color);
        y += this.lineHeight() + 1;
        line = '';
      }
      line += line ? ` ${word}` : word;
    }
    this.centered(line, x, y, color);
    return y + this.lineHeight() + 1;
  }

  button(text, x, y, onClick) {
    const area = {
      x,
      y: y - this.ctx.measureText('').fontBoundingBoxAscent,
      width: this.width(text),
      height: this.lineHeight(),
    };
    this.text(text, x + 1, y + 1, 'black');
    this.text(text, x, y, contains(area, this.pointer) ? DARK_BLUE : ORANGE);
    this.clickable(area, onClick);
  }

  centeredButton(text, x, y, onClick) {
    this.button(text, x - this.width(text) / 2, y, onClick);
  }

  clickable(area, onClick) {
    this.buttons.push({area, onClick});
  }

  // Clicks the button at the pointer, if there is one, and returns whether there was.
  click() {
    const [closest] = this.buttons
      .map((button) => ({
        ...button,
        distance: distanceTo(button.area, this.pointer),
      }))
      .filter(({distance}) => distance <= REACH)
      .sort((a, b) => a.distance - b.distance);
    closest?.onClick();
    return !!closest;
  }
}

const distanceTo = ({x, y, width, height}, point) =>
  Math.hypot(
    Math.max(x - point.x, 0, point.x - x - width),
    Math.max(y - point.y, 0, point.y - y - height),
  );

const contains = (area, point) => distanceTo(area, point) === 0;
