(() => {
  'use strict';

  const outlines = {
    key: ['M-.15,-.06H.48V.14H.36V.035H.28V.12H.17V.035H-.15ZM-.11,0a.19,.19 0 1 1-.38,0a.19,.19 0 1 1 .38,0M-.23,0a.07,.07 0 1 1-.14,0a.07,.07 0 1 1 .14,0', 'M-.11,-.03H.42'],
    letter: ['M-.48,-.3h.96v.6h-.96z', 'M-.46,-.27L0,.07l.46,-.34M-.46,.27l.28,-.2M.46,.27l-.28,-.2', 'M.09,.065a.09,.085 0 1 1-.18,0a.09,.085 0 1 1 .18,0'],
    pocketwatch: ['M-.05,-.37v-.13h.12v.13M.41,.03a.41,.41 0 1 1-.82,0a.41,.41 0 1 1 .82,0', 'M.32,.03a.32,.32 0 1 1-.64,0a.32,.32 0 1 1 .64,0M0,-.25v.08M0,.24v.07M-.28,.03h.07M.21,.03h.07M0,.03v-.15M0,.03L.135,.13'],
    ring: ['M.47,.07a.47,.31 0 1 1-.94,0a.47,.31 0 1 1 .94,0M.33,.07a.33,.19 0 1 1-.66,0a.33,.19 0 1 1 .66,0', 'M-.29,.26q.3,.16 .59,0', 'M-.15,-.27l.1,-.14h.13l.1,.14-.18,.14z'],
    feather: ['M-.49,.28q.19,-.45 .56,-.56Q.31,-.39 .49,-.27Q.38,-.13 .22,-.07l.09,-.015q-.24,.24-.59,.29z', 'M-.48,.26Q-.13,.015 .42,-.22M-.20,.095l.15,-.22M-.03,.01l.17,-.18M.12,-.075l.17,-.145'],
    glasses: ['M-.06,.005a.21,.18 0 1 1-.42,0a.21,.18 0 1 1 .42,0M-.12,.005a.15,.12 0 1 1-.3,0a.15,.12 0 1 1 .3,0M.48,.005a.21,.18 0 1 1-.42,0a.21,.18 0 1 1 .42,0M.42,.005a.15,.12 0 1 1-.3,0a.15,.12 0 1 1 .3,0', 'M-.06,-.015q.06,-.09 .12,0M-.46,-.05l-.02,-.16M.46,-.05l.02,-.16'],
    comb: ['M-.48,-.18q.48,-.15 .96,0l-.025,.12h-.91z', 'M-.41,-.09l.01,.26M-.31,-.09v.24M-.21,-.09v.235M-.11,-.09v.23M-.01,-.09v.23M.09,-.09v.23M.19,-.09v.235M.29,-.09v.24M.39,-.09v.26'],
    ribbon: ['M-.045,-.02Q-.32,-.32 -.46,-.15Q-.62,.055 -.19,.07l-.21,.27.14,-.024.06,.08L0,.105 .20,.396.06,-.08.14,.026-.21,-.27Q.62,.055 .46,-.15Q.32,-.32 .045,-.02Z', 'M-.40,-.12Q-.2,-.10 -.06,.025M.4,-.12Q.2,-.10 .06,.025M-.20,.24L-.045,.10M.20,.24L.045,.10', 'M-.07,-.04H.07V.095H-.07Z'],
    spool: ['M-.31,-.24h.62v.09l-.11,.04v.24l.13,.05v.1h-.66v-.1l.13,-.05v-.24l-.11,-.04z', 'M-.2,-.085h.39M-.2,-.02h.39M-.2,.045h.39M-.2,.11h.39M-.20,-.11Q-.32,.055 -.49,.08'],
    thimble: ['M-.35,.25l.075,-.30C-.21,-.38 .20,-.38 .265,-.05l.08,.3z', 'M-.32,.16h.64M-.21,-.07h.055m.055,0h.055m.06,0h.055m.055,0h.055M-.17,.04h.055m.055,0h.055m.06,0h.055m.055,0h.055'],
    spoon: ['M-.47,-.035l.58,-.035Q.18,-.21 .34,-.16Q.52,-.12 .48,.045Q.42,.21 .23,.135L.1,.035l-.57,.03Z', 'M.18,-.055Q.34,-.155 .42,-.06M-.42,.015l.48,-.023'],
    shell: ['M-.075,.32q-.45,-.08-.41,-.43l.10,-.087.13,-.043.15,-.024.14,.007.14,.034.13,.067.10,.123Q.41,.13 .105,.32Z', 'M-.075,.28l-.32,-.40M-.04,.27l-.245,-.473M0,.27l-.14,-.50M.035,.27l.025,-.49M.065,.27l.16,-.437M.085,.27l.28,-.34'],
    apple: ['M.01,-.22Q-.35,-.405 -.45,-.09Q-.47,.245 -.18,.335Q-.09,.36 0,.285Q.18,.40 .34,.18Q.57,-.19 .25,-.275Q.17,-.3 .01,-.22Z', 'M.01,-.21q-.075,-.11 .055,-.25M-.36,-.10q.025,-.105 .13,-.145', 'M.02,-.31q.19,-.12 .34,-.08q-.12,.145-.34,.08z'],
    candle: ['M-.21,-.2Q0,-.27 .21,-.2v.62h-.42Z', 'M-.16,-.19q.1,.08 .18,.015q.075,-.05 .15,-.01M-.11,-.11v.10m.20,-.105v.16M0,-.255v.07', 'M-.03,-.275q-.105,-.095 .055,-.23q.085,.205-.055,.23z'],
    locket: ['M-.04,-.30v-.08h.08v.08M0,.36Q-.42,.10 -.37,-.14Q-.34,-.38 0,-.20Q.34,-.38 .37,-.14Q.42,.10 0,.36Z', 'M0,.26Q-.31,.06 -.29,-.13Q-.25,-.28 0,-.12Q.28,-.28 .29,-.13Q.31,.06 0,.26Z'],
    paintbrush: ['M-.48,.022l.7,-.093.01,.12-.694,.04z', 'M-.40,.049l.55,-.055', 'M.14,-.06l.14,-.025Q.43,-.23 .49,-.14Q.50,.02 .31,.08L.15,.055Z']
  };
  const paths = new Map();

  function shade(tint, multiplier) {
    const color = /^#[\da-f]{6}$/i.test(tint) ? tint : '#927452';
    const channels = [1, 3, 5].map(index => Math.round(parseInt(color.slice(index, index + 2), 16) * multiplier));
    return `rgb(${channels.map(channel => Math.min(255, channel)).join(',')})`;
  }

  function draw(ctx, prop, area, art) {
    if (!Object.hasOwn(outlines, prop.kind)) return;
    if (!paths.has(prop.kind)) paths.set(prop.kind, outlines[prop.kind].map(description => new Path2D(description)));
    const [body, details, accent] = paths.get(prop.kind);
    ctx.save();
    ctx.translate(area.left + prop.anchor[0] * area.width, area.top + prop.anchor[1] * area.height);
    ctx.rotate(prop.rotation || 0);
    const width = prop.width * area.width;
    ctx.scale(width, width);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = .028;
    ctx.strokeStyle = shade(prop.tint, .53);
    const surface = ctx.createLinearGradient(-.2, -.3, .25, .34);
    surface.addColorStop(0, shade(prop.tint, 1.15));
    surface.addColorStop(1, shade(prop.tint, .76));
    ctx.fillStyle = surface;
    ctx.fill(body, 'evenodd');
    ctx.stroke(body);
    ctx.strokeStyle = shade(prop.tint, 1.22);
    ctx.lineWidth = .019;
    ctx.stroke(details);
    if (accent) {
      ctx.fillStyle = shade(prop.tint, .69);
      ctx.fill(accent);
    }
    ctx.restore();

    if (!prop.occluders?.length) return;
    ctx.save();
    ctx.beginPath();
    for (const polygon of prop.occluders) {
      polygon.forEach(([x, y], index) => {
        const px = area.left + x * area.width;
        const py = area.top + y * area.height;
        if (index === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
    }
    ctx.clip();
    ctx.drawImage(art, area.left, area.top, area.width, area.height);
    ctx.restore();
  }

  globalThis.LetterProps = { draw, kinds: Object.keys(outlines) };
})();
