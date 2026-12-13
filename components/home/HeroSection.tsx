'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { ArrowDown, ArrowUpRight } from 'lucide-react';
import { createOrbit } from './orbit';
import styles from './HeroSection.module.css';

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => clamp(v) ** 2 * (3 - 2 * clamp(v));

export default function HeroSection() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const track = root.current!;
    const element = (name: string) =>
      track.querySelector<HTMLElement>('.' + styles[name])!;
    const stage = element('stage'),
      copy = element('copy'),
      art = element('art'),
      depth = element('depth'),
      button = element('explore');
    const label = button.querySelector('span')!;
    const canvas = art.querySelector('canvas')!,
      clip = art.querySelector('video')!;
    const ctx = canvas.getContext('2d');
    if (
      !ctx ||
      !window.Path2D ||
      !window.IntersectionObserver ||
      !window.ResizeObserver
    )
      return;
    const render = createOrbit(ctx);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const device = navigator as Navigator & {
      deviceMemory?: number;
      connection?: { saveData?: boolean };
    };
    const staticMode = !!device.connection?.saveData;
    const videoMode =
      (device.deviceMemory ?? Infinity) <= 4 ||
      navigator.hardwareConcurrency <= 4;
    let disposed = false,
      visible = false,
      frame = 0,
      last = 0,
      time = 0,
      x = 0,
      y = 0,
      tx = 0,
      ty = 0;
    let progress = 0,
      previousRun = 0,
      focusIntro = false,
      stacked = false,
      scale = 1;
    const animate = (now: number) => {
      if (now - last >= 33) {
        time += Math.min(now - last, 50) / 1000;
        last = now;
        x += (tx - x) * 0.09;
        y += (ty - y) * 0.09;
        render(time, x, y);
      }
      frame = requestAnimationFrame(animate);
    };
    function sync() {
      cancelAnimationFrame(frame);
      const active =
        visible && !document.hidden && !reduced.matches && !staticMode;
      stage.classList.toggle(styles.sleep, !active);
      if (!active) {
        clip.pause();
        if (reduced.matches) art.classList.remove(styles.playing);
      } else if (videoMode) {
        clip.muted = true;
        if (!clip.hasAttribute('src')) clip.src = '/orbit/orbit.mp4';
        clip.play().catch(() => {
          if (!disposed && clip.paused) art.classList.remove(styles.playing);
        });
      } else frame = requestAnimationFrame(animate);
    }
    function layout() {
      if (disposed) return;
      const run = track.offsetHeight - stage.offsetHeight;
      const distance = -track.getBoundingClientRect().top;
      if (
        run > 0 &&
        previousRun > 0 &&
        run !== previousRun &&
        distance > 0 &&
        distance <= previousRun + 1
      ) {
        window.scrollBy({
          top: run * clamp(distance / previousRun) - distance,
          behavior: 'instant',
        });
      }
      previousRun = run;
      progress = run > 0 ? clamp(-track.getBoundingClientRect().top / run) : 1;
      const f = smooth(progress);
      copy.inert = progress < 0.5;
      if (focusIntro && progress > 0.93) {
        focusIntro = false;
        if (document.activeElement === button)
          copy.focus({ preventScroll: true });
      }
      copy.style.opacity = String(smooth((progress - 0.34) / 0.56));
      copy.style.transform = 'translateY(' + (1 - f) * 45 + 'px)';
      art.style.left = 50 + (stacked ? 0 : 27) * f + '%';
      art.style.transform =
        'translate(-50%,-50%) scale(' + (1 + (scale - 1) * f) + ')';
      depth.style.opacity = String(1 - f * (stacked ? 0.65 : 0.75));
      depth.style.transform =
        'scale(' + (1 + 0.18 * f) + ') translateY(' + -5 * f + '%)';
      art.style.opacity = String(stacked ? 1 - 0.83 * f : 1);
      const text = progress > 0.93 ? 'Seguí explorando' : 'Descubrí Quepia';
      if (label.textContent !== text) label.textContent = text;
    }
    function resize() {
      const width = track.clientWidth;
      stacked =
        width <= 640 &&
        !(width >= 540 && matchMedia('(max-height:549px)').matches);
      scale = stacked ? 1 : Math.min(1, (width * 0.44) / art.offsetWidth);
      const line = copy.querySelector('h1 span')!;
      copy.style.setProperty(
        '--fit',
        String(
          Math.min(1.35, ((stacked ? 0.87 : 0.49) * width) / line.clientWidth),
        ),
      );
      layout();
    }
    function explore() {
      const behavior = reduced.matches ? 'instant' : 'smooth';
      if (progress > 0.93)
        document
          .getElementById('trabajos-recientes')
          ?.scrollIntoView({ behavior });
      else {
        focusIntro = true;
        window.scrollBy({
          top: track.getBoundingClientRect().bottom - stage.offsetHeight,
          behavior,
        });
      }
    }
    function pointer(e: PointerEvent) {
      if (e.pointerType === 'touch' || videoMode) return;
      const box = stage.getBoundingClientRect();
      tx = ((e.clientX - box.left) / box.width - 0.5) * 0.85;
      ty = ((e.clientY - box.top) / box.height - 0.5) * 0.8;
    }
    const events = new AbortController();
    const options = { signal: events.signal };
    stage.addEventListener('pointermove', pointer, options);
    stage.addEventListener(
      'pointerleave',
      () => {
        tx = ty = 0;
      },
      options,
    );
    clip.addEventListener(
      'playing',
      () => art.classList.add(styles.playing),
      options,
    );
    clip.addEventListener(
      'error',
      () => art.classList.remove(styles.playing),
      options,
    );
    reduced.addEventListener(
      'change',
      () => {
        sync();
        resize();
      },
      options,
    );
    document.addEventListener('visibilitychange', sync, options);
    window.addEventListener('scroll', layout, { ...options, passive: true });
    window.addEventListener('pageshow', resize, options);
    button.addEventListener('click', explore, options);
    render(0, 0, 0);
    track.classList.add(styles.ready);
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    }, { rootMargin: '-1px 0px' });
    observer.observe(stage);
    const sizes = new ResizeObserver(resize);
    sizes.observe(stage);
    sizes.observe(copy.querySelector('h1 span')!);
    resize();
    return () => {
      disposed = true;
      events.abort();
      cancelAnimationFrame(frame);
      observer.disconnect();
      sizes.disconnect();
      clip.pause();
    };
  }, []);
  return (
    <div className={styles.track} ref={root}>
      <div className={styles.stage}>
        <div className={styles.depth} aria-hidden="true">
          {['far', 'middle', 'near'].map((plane) => (
            <div key={plane} className={styles.plane + ' ' + styles[plane]} />
          ))}
        </div>
        <div className={styles.scene}>
          <div className={styles.copy} tabIndex={-1}>
            <h1>
              <span>(RE)INVENTÁ</span>{' '}
              <span>
                TU MARCA<em>.</em>
              </span>
            </h1>
            <p>
              Branding, redes sociales y producción audiovisual para marcas de
              Córdoba.
            </p>
            <div className={styles.actions}>
              <Link href="/contacto">
                Iniciar un proyecto <ArrowUpRight aria-hidden size={19} />
              </Link>
              <a href="#trabajos-recientes">
                Ver trabajos <ArrowDown aria-hidden size={19} />
              </a>
            </div>
          </div>
          <div className={styles.art} aria-hidden="true">
            <canvas width="880" height="880" />
            <video muted playsInline loop preload="none" />
          </div>
        </div>
        <div className={styles.bar}>
          Villa Carlos Paz · Córdoba
          <button type="button" className={styles.explore}>
            <span>Descubrí Quepia</span>
            <ArrowDown aria-hidden size={34} />
          </button>
        </div>
      </div>
    </div>
  );
}
