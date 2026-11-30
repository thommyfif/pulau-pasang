// All the DOM the player reads at a glance: score, tide gauge, vitals, hotbar,
// toasts and the title, pause and end screens.
import { BLOCKS, HOTBAR, SCORE_TARGET } from './config.js';

const $ = (id) => document.getElementById(id);

export class HUD {
  constructor() {
    this.el = {
      hud: $('hud'), score: $('score'), combo: $('combo'), objective: $('objective'),
      goalbar: $('goalbar'), tides: $('tides'), tideLabel: $('tideLabel'),
      tideFill: $('tideFill'), tideMark: $('tideMark'), tideClock: $('tideClock'),
      health: $('healthbar'), breath: $('breathbar'), hotbar: $('hotbar'),
      toasts: $('toasts'), hint: $('hint'), waterTint: $('waterTint'),
      title: $('title'), end: $('endScreen'), resume: $('resume'),
      endTitle: $('endTitle'), endBlurb: $('endBlurb'), endScore: $('endScore'),
      endPearls: $('endPearls'), endKills: $('endKills'), endTides: $('endTides'),
      endEyebrow: $('endEyebrow'), bestTitle: $('bestTitle'), bestEnd: $('bestEnd'),
      seedLabel: $('seedLabel'), startBtn: $('startBtn'), againBtn: $('againBtn'),
      vitals: document.querySelector('.hud-vitals'),
    };
    this.slots = [];
    this.last = {};
    this.buildHotbar();
    this.activeBlock = HOTBAR[0];
  }

  // Writing a string to the DOM every frame is wasted layout work. Remember the
  // last value of each readout and only touch the node when it changed.
  setText(id, value) {
    if (this.last[id] === value) return;
    this.last[id] = value;
    this.el[id].textContent = value;
  }

  setWidth(id, pct) {
    const v = Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10;
    if (this.last[id] === v) return;
    this.last[id] = v;
    this.el[id].style.width = `${v}%`;
  }

  buildHotbar() {
    this.el.hotbar.innerHTML = '';
    for (const id of HOTBAR) {
      const block = BLOCKS[id];
      const slot = document.createElement('div');
      slot.className = 'slot';
      slot.style.setProperty('--swatch', `rgb(${block.color.map((c) => Math.round(c * 255)).join(',')})`);
      slot.innerHTML = `<em>${block.key}</em><span>${block.name.split(' ')[0]}</span>`;
      this.el.hotbar.appendChild(slot);
      this.slots.push({ id, el: slot });
    }
  }

  setActiveBlock(id) {
    this.activeBlock = id;
    this.last.activeBlock = id;
    for (const s of this.slots) s.el.classList.toggle('active', s.id === id);
  }

  showHud(on) { this.el.hud.classList.toggle('hidden', !on); }
  showTitle(on) { this.el.title.classList.toggle('hidden', !on); }
  showResume(on) { this.el.resume.classList.toggle('hidden', !on); }
  showEnd(on) { this.el.end.classList.toggle('hidden', !on); }

  setHint(text, fade = false) {
    this.el.hint.textContent = text;
    this.el.hint.classList.toggle('gone', fade);
  }

  tideClock(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  update(s) {
    this.setText('score', Math.round(s.score).toLocaleString('en-US'));
    const combo = s.combo > 1.02 ? `×${s.combo.toFixed(1)} tide combo` : '';
    if (this.last.combo !== combo) {
      this.last.combo = combo;
      this.el.combo.textContent = combo;
      this.el.combo.classList.toggle('on', combo !== '');
    }

    this.setText('objective', s.swell
      ? `Outlast the great swell — ${Math.ceil(s.swellLeft)}s`
      : `Crown the tide — ${Math.min(Math.round(s.score), SCORE_TARGET)} / ${SCORE_TARGET}`);
    this.setWidth('goalbar', Math.min(100, (s.score / SCORE_TARGET) * 100));

    this.setText('tides', s.swell
      ? 'The eighth swell is here'
      : `Tide ${s.tideIndex} of ${s.tideTotal} · ${s.tidesLeft} left`);

    this.setText('tideLabel', s.tideLabel);
    const span = Math.max(0.001, s.tideHigh - s.tideLow);
    const pct = Math.round(Math.max(0, Math.min(100, ((s.tide - s.tideLow) / span) * 100)) * 10) / 10;
    if (this.last.tidePct !== pct) {
      this.last.tidePct = pct;
      this.el.tideFill.style.height = `${pct}%`;
      this.el.tideMark.style.bottom = `${pct}%`;
    }
    this.setText('tideClock', this.tideClock(s.phaseTime));

    this.setWidth('health', s.health);
    this.setWidth('breath', s.breath);
    // A red rim pulse while Vigor is nearly gone: the player reads danger even
    // with their eyes on the tide gauge.
    const low = s.health < 30;
    if (this.last.low !== low) {
      this.last.low = low;
      this.el.vitals?.classList.toggle('low', low);
    }
    if (this.last.under !== !!s.underwater) {
      this.last.under = !!s.underwater;
      this.el.waterTint.classList.toggle('on', !!s.underwater);
    }
    if (this.last.activeBlock !== s.activeBlock) {
      this.last.activeBlock = s.activeBlock;
      for (const slot of this.slots) slot.el.classList.toggle('active', slot.id === s.activeBlock);
    }
  }

  toast(text, kind = '') {
    const div = document.createElement('div');
    div.className = `toast ${kind}`;
    div.textContent = text;
    this.el.toasts.appendChild(div);
    while (this.el.toasts.children.length > 4) this.el.toasts.removeChild(this.el.toasts.firstChild);
    setTimeout(() => {
      div.style.transition = 'opacity 0.6s';
      div.style.opacity = '0';
      setTimeout(() => div.remove(), 620);
    }, 2600);
  }

  showEndScreen(win, stats, best) {
    this.el.endEyebrow.textContent = win ? 'the tide is crowned' : 'the sea took you';
    this.el.endTitle.textContent = win ? 'Pulau Pasang is yours' : 'The tide closed over you';
    this.el.endTitle.classList.toggle('won', win);
    this.el.endBlurb.textContent = win
      ? 'You read the water and built with it. The Srikandi Tengkorak bow from the shallows, and the pearl beds are yours for another season.'
      : 'The skull maidens keep their island. Next time, terrace higher, rim your pools, and keep the deep at arm\u2019s length.';
    this.el.endScore.textContent = Math.round(stats.score).toLocaleString('en-US');
    this.el.endPearls.textContent = stats.pearls;
    this.el.endKills.textContent = stats.kills;
    this.el.endTides.textContent = stats.tides;
    this.el.bestEnd.textContent = Math.round(best).toLocaleString('en-US');
    this.showEnd(true);
  }

  setBest(best) {
    const text = Math.round(best).toLocaleString('en-US');
    this.el.bestTitle.textContent = text;
    this.el.bestEnd.textContent = text;
  }
}
