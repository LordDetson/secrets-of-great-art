(() => {
  'use strict';

  const game = globalThis.LetterGame;
  const homePose = () => ({ x: 0.5, y: 0.5, zoom: 1 });
  const MAX_ZOOM = 4;

  function bitmap(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  function drawChanges(image, changes) {
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    const output = bitmap(width, height);
    const ctx = output.getContext('2d');
    ctx.drawImage(image, 0, 0);

    for (const change of changes) {
      const effect = change.effect;
      if (effect.type === 'prop') {
        globalThis.LetterProps.draw(ctx, effect.prop, { left: 0, top: 0, width, height }, image);
        continue;
      }
      const points = change.polygon || Array.from({ length: 24 }, (_, index) => {
        const angle = index * Math.PI / 12;
        return [change.x + Math.cos(angle) * change.radius,
          change.y + Math.sin(angle) * change.radius * width / height];
      });
      const pixels = points.map(([x, y]) => [x * width, y * height]);
      const x = Math.max(0, Math.floor(Math.min(...pixels.map(point => point[0])) - 4));
      const y = Math.max(0, Math.floor(Math.min(...pixels.map(point => point[1])) - 4));
      const w = Math.min(width - x, Math.ceil(Math.max(...pixels.map(point => point[0])) + 4) - x);
      const h = Math.min(height - y, Math.ceil(Math.max(...pixels.map(point => point[1])) + 4) - y);
      const patch = bitmap(w, h);
      const paint = patch.getContext('2d');

      if (effect.type === 'color') {
        paint.drawImage(image, x, y, w, h, 0, 0, w, h);
        paint.globalCompositeOperation = 'color';
        paint.globalAlpha = effect.alpha;
        paint.fillStyle = effect.color;
        paint.fillRect(0, 0, w, h);
      } else {
        paint.drawImage(image, effect.sourceX * width - w / 2, effect.sourceY * height - h / 2,
          w, h, 0, 0, w, h);
      }

      const mask = bitmap(w, h);
      const matte = mask.getContext('2d');
      if ('filter' in matte) matte.filter = 'blur(1.7px)';
      matte.beginPath();
      pixels.forEach(([px, py], index) => {
        if (index === 0) matte.moveTo(px - x, py - y);
        else matte.lineTo(px - x, py - y);
      });
      matte.closePath();
      matte.fill();
      paint.globalAlpha = 1;
      paint.globalCompositeOperation = 'destination-in';
      paint.drawImage(mask, 0, 0);
      ctx.drawImage(patch, x, y);
    }

    return output;
  }

  function drawProp(ctx, item, x, y, width) {
    const scale = width / 1500;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.rotate(item.prop === 'letter' ? -.22 : -.42);
    ctx.shadowColor = '#1c100da8';
    ctx.shadowBlur = 5 * scale;
    ctx.shadowOffsetY = 3 * scale;
    ctx.lineWidth = 2;
    if (item.prop === 'letter') {
      const paper = ctx.createLinearGradient(-34, -22, 34, 22);
      paper.addColorStop(0, '#887759');
      paper.addColorStop(1, '#60523e');
      ctx.fillStyle = paper;
      ctx.strokeStyle = '#483c2e';
      ctx.fillRect(-34, -22, 68, 44);
      ctx.strokeRect(-34, -22, 68, 44);
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#807055';
      ctx.beginPath();
      ctx.moveTo(-33, -21);
      ctx.lineTo(0, 5);
      ctx.lineTo(33, -21);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#553b33';
      ctx.beginPath();
      ctx.arc(0, 4, 6, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const brass = ctx.createLinearGradient(0, -13, 0, 12);
      brass.addColorStop(0, '#85724c');
      brass.addColorStop(0.52, '#756343');
      brass.addColorStop(1, '#544532');
      ctx.fillStyle = brass;
      ctx.strokeStyle = '#3e3326';
      ctx.beginPath();
      ctx.moveTo(-16, -4);
      ctx.lineTo(35, -4);
      ctx.lineTo(35, 10);
      ctx.lineTo(27, 10);
      ctx.lineTo(27, 4);
      ctx.lineTo(20, 4);
      ctx.lineTo(20, 9);
      ctx.lineTo(14, 9);
      ctx.lineTo(14, 4);
      ctx.lineTo(-16, 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-23, 0, 12, 0, Math.PI * 2);
      ctx.arc(-23, 0, 5, 0, Math.PI * 2);
      ctx.fill('evenodd');
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawMarker(ctx, item, area, isHint) {
    const x = area.left + item.x * area.width;
    const y = area.top + item.y * area.height;
    const sourceRadius = item.radius || .035;
    const radius = isHint ? Math.max(15, Math.min(37, sourceRadius * area.width + 3)) : 10;

    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.strokeStyle = '#2c1e16';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = isHint ? '#fff1aa' : '#f6c682';
    ctx.lineWidth = 2.5;
    if (isHint) ctx.setLineDash([6, 3]);
    ctx.stroke();
    if (!isHint) {
      ctx.beginPath();
      ctx.moveTo(x - 4, y);
      ctx.lineTo(x - 1, y + 3);
      ctx.lineTo(x + 5, y - 4);
      ctx.stroke();
    }
    ctx.restore();
  }

  function createBoards(canvases, episode, readFound, onTap, onError) {
    const image = new Image();
    const allItems = episode.targets || episode.changes;
    const pointers = new Map();
    const contexts = canvases.map(canvas => canvas.getContext('2d'));
    let pose = homePose();
    let modified;
    let hinted;
    let hintUntil = 0;
    let hintTimer;
    let gesture;
    let ready = false;
    let disposed = false;

    function currentArea(canvas, forPose = pose) {
      return game.artRect(canvas.clientWidth, canvas.clientHeight, image.naturalWidth, image.naturalHeight, forPose);
    }

    function draw() {
      if (disposed || !ready) return;
      const found = readFound();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvases.forEach((canvas, index) => {
        const ctx = contexts[index];
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (!width || !height) return;
        const pixelWidth = Math.round(width * dpr);
        const pixelHeight = Math.round(height * dpr);
        if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
        if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
        ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
        ctx.clearRect(0, 0, width, height);
        const area = currentArea(canvas);
        ctx.drawImage(index === 1 ? modified : image, area.left, area.top, area.width, area.height);
        for (const item of allItems) {
          if (item.prop && !found.includes(item.id)) {
            if (typeof item.prop === 'string') {
              drawProp(ctx, item, area.left + item.x * area.width, area.top + item.y * area.height, area.width);
            } else {
              globalThis.LetterProps.draw(ctx, item.prop, area, image);
            }
          }
          if (!item.prop && found.includes(item.id)) drawMarker(ctx, item, area, false);
        }
        if (hinted && Date.now() < hintUntil && !found.includes(hinted.id)) drawMarker(ctx, hinted, area, true);
      });
    }

    function setPose(next) {
      pose = next.zoom <= 1 ? homePose() : next;
      draw();
    }

    function anchor(canvas, point, x, y, zoom) {
      return game.anchorPose(point, x, y, currentArea(canvas, homePose()),
        game.clamp(zoom, 1, MAX_ZOOM));
    }

    function hint(item) {
      if (!ready || !item) return;
      hinted = item;
      hintUntil = Date.now() + 2300;
      clearTimeout(hintTimer);
      hintTimer = setTimeout(draw, 2320);
      setPose(pose.zoom > 1 ? { x: item.x, y: item.y, zoom: pose.zoom } : pose);
    }

    function sample(canvas, event) {
      const bounds = canvas.getBoundingClientRect();
      return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    }

    function pinchGeometry() {
      const [first, second] = pointers.values();
      return {
        x: (first.x + second.x) / 2,
        y: (first.y + second.y) / 2,
        distance: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y))
      };
    }

    function begin(event) {
      const canvas = event.currentTarget;
      if (!ready || (gesture && gesture.canvas !== canvas) || pointers.size >= 2
          || (event.pointerType === 'mouse' && event.button !== 0)) return;
      const point = sample(canvas, event);
      canvas.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, point);
      if (pointers.size === 1) {
        gesture = { canvas, start: point, art: game.toArt(point.x, point.y, currentArea(canvas)), moved: false };
      } else {
        const pinch = pinchGeometry();
        gesture.pinch = { ...pinch, art: game.toArt(pinch.x, pinch.y, currentArea(canvas)), zoom: pose.zoom };
        gesture.moved = true;
      }
    }

    function move(event) {
      if (!pointers.has(event.pointerId)) return;
      const canvas = event.currentTarget;
      const point = sample(canvas, event);
      pointers.set(event.pointerId, point);
      if (pointers.size === 2) {
        const pinch = pinchGeometry();
        const start = gesture.pinch;
        setPose(anchor(canvas, start.art, pinch.x, pinch.y, start.zoom * pinch.distance / start.distance));
        return;
      }
      if (!gesture.moved && Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) > 8) {
        gesture.moved = true;
      }
      if (gesture.moved && pose.zoom > 1) {
        setPose(anchor(canvas, gesture.art, point.x, point.y, pose.zoom));
      }
    }

    function end(event) {
      if (!pointers.has(event.pointerId)) return;
      const canvas = event.currentTarget;
      pointers.delete(event.pointerId);
      if (pointers.size) {
        const [point] = pointers.values();
        gesture.art = game.toArt(point.x, point.y, currentArea(canvas));
        return;
      }
      const point = sample(canvas, event);
      if (event.type === 'pointerup' && !gesture.moved
          && Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) <= 8) {
        const normalized = game.toArt(point.x, point.y, currentArea(canvas));
        onTap(normalized.x, normalized.y, image.naturalHeight / image.naturalWidth);
      }
      gesture = undefined;
    }

    const listener = [
      ['pointerdown', begin], ['pointermove', move], ['pointerup', end], ['pointercancel', end]
    ];
    for (const canvas of canvases) {
      for (const [type, handler] of listener) canvas.addEventListener(type, handler);
    }
    window.addEventListener('resize', draw);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(draw) : null;
    if (observer) canvases.forEach(canvas => observer.observe(canvas));
    image.onload = () => {
      if (disposed) return;
      if (episode.changes) modified = drawChanges(image, episode.changes);
      ready = true;
      draw();
    };
    image.onerror = onError;
    image.src = episode.image;

    return {
      draw, hint,
      dispose() {
        disposed = true;
        image.onload = null;
        image.onerror = null;
        clearTimeout(hintTimer);
        window.removeEventListener('resize', draw);
        if (observer) observer.disconnect();
        for (const canvas of canvases) {
          for (const [type, handler] of listener) canvas.removeEventListener(type, handler);
        }
      }
    };
  }

  globalThis.LetterBoards = { createBoards };
})();
