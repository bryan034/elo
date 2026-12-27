const platforms = [[235, 454], [500, 372], [765, 290]];
const landings = [.14, 1.01, 1.88];
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const mix = (a: number, b: number, amount: number) => a + (b - a) * amount;
const arc = (progress: number) => 4 * progress * (1 - progress);
const translate = (x: number, y: number) => `translate(${x} ${y})`;

export function animateIntro(scene: SVGSVGElement, finish: () => void) {
 const find = (selector: string) => scene.querySelector<SVGElement>(selector)!;
 const bay = find('.intro-bay');
 const dawn = find('.intro-dawn');
 const logo = find('.intro-logo');
 const pip = find('.intro-pip');
 const trails = [...scene.querySelectorAll('path.intro-trail')];
 const pads = [...scene.querySelectorAll('.intro-pad')].map(pad => ({
  pad, ring: pad.querySelector('.intro-ring')!, star: pad.querySelector('.intro-star')!,
  sparks: [...pad.querySelectorAll('.intro-spark')],
 }));
 const landing = document.querySelector<HTMLElement>('.landing')!;
 const logoTarget = landing.querySelector('.brand-logo')!;
 const pipTarget = landing.querySelector('.access-welcome-pip')!;
 let logoBox = logoTarget.getBoundingClientRect();
 let pipBox = pipTarget.getBoundingClientRect();
 const width = scene.clientWidth;
 const height = scene.clientHeight;
 const unit = Math.min(width / 854, height / 536, Math.max(width / 1000, height / 980));
 const x = (value: number) => width / 2 + (value - 500) * unit;
 const y = (value: number) => height / 2 + (value - 300) * unit;
 bay.setAttribute('transform', `${translate(x(0), y(0))} scale(${unit})`);
 const bottom = height / (2 * unit) + 300;
 const leafScale = Math.max(1, (bottom - 360) / 300);
 find('.intro-leaves').setAttribute('transform', `translate(0 ${bottom - 600 * leafScale}) scale(1 ${leafScale})`);
 const logoScale = Math.min(width * .58 / 288, height * .22 / 100);
 const centerY = height * .545;
 let frame = 0;
 const start = performance.now();
 function tick(now: number) {
  const t = (now - start) / 1000;
  if (t >= 4.1) return finish();
  const progress = (a: number, b: number) => clamp((t - a) / (b - a));
  const ease = (a: number, b: number) => {
   const p = progress(a, b);
   return p * p * (3 - 2 * p);
  };
  const gather = ease(2.15, 2.89);
  const reveal = ease(3.13, 3.94);
  if (t >= 3.1) {
   logoBox = logoTarget.getBoundingClientRect();
   pipBox = pipTarget.getBoundingClientRect();
  }
  bay.style.opacity = String(1 - ease(2.31, 2.79));
  const glow = ease(2.05, 2.85);
  dawn.setAttribute('r', String(glow * Math.max(width, height)));
  dawn.style.opacity = String(Math.sin(glow * Math.PI));
  scene.style.backgroundColor = `color-mix(in srgb, var(--mint-mist) ${100 * (1 - ease(3.65, 4.05))}%, transparent)`;
  logo.style.opacity = String(ease(2.61, 2.9));
  logo.setAttribute('x', String(mix(width / 2 - 144 * logoScale, logoBox.left, reveal)));
  logo.setAttribute('y', String(mix(centerY - 50 * logoScale, logoBox.top, reveal)));
  logo.setAttribute('width', String(mix(288 * logoScale, logoBox.width, reveal)));
  logo.setAttribute('height', String(mix(100 * logoScale, logoBox.height, reveal)));

  // The logo's three diagonal dots are 28 units apart in its 288 × 100 viewBox.
  const points = platforms.map(([px, py], i) => [
   mix(x(px), width / 2 + (28 * i - 130) * logoScale, gather),
   mix(y(py), centerY + (28 - 28 * i) * logoScale, gather),
  ]);
  let px = x(235), py = y(454), size = 196 * unit, lean = 0, stretch = 0;
  pads.forEach(({ pad, ring, sparks, star }, i) => {
   const [cx, cy] = points[i];
   const hit = landings[i];
   const pulse = Math.sin(Math.PI * progress(hit, hit + .18));
   const burst = progress(hit, hit + .46);
   const sx = mix(unit, 10.5 * logoScale / 97, gather);
   const sy = mix(unit * (1 - .13 * pulse), 10.5 * logoScale / 34, gather);
   pad.setAttribute('transform', `${translate(cx, cy)} scale(${sx} ${sy})`);
   pad.setAttribute('opacity', String((.65 + .35 * ease(hit - .22, hit)) * (1 - ease(2.73, 2.89))));
   ring.setAttribute('transform', `scale(${1 + burst * .64})`);
   ring.setAttribute('opacity', String(t < hit ? 0 : 1 - burst));
   star.setAttribute('opacity', String(i ? 1 - ease(hit - .2, hit) : 0));
   star.setAttribute('y', String(-42 + Math.sin(5 * t + i) * 6));
   sparks.forEach((spark, j) => {
    spark.setAttribute('opacity', String(t < hit ? 0 : 1 - burst ** 2));
    spark.setAttribute('transform', translate((j / 6 - 1) * (34 + 98 * burst), -(50 + j * 31 % 89) * burst + 93 * burst ** 2));
   });
   stretch -= .16 * pulse;
   if (i === 2) return;
   const launch = hit + .25;
   const flight = progress(launch, landings[i + 1]);
   const [nextX, nextY] = points[i + 1];
   const path = trails[i];
   path.setAttribute('d', `M${cx} ${cy}Q${(cx + nextX) / 2} ${(cy + nextY) / 2 - 226 * unit * (1 - gather)} ${nextX} ${nextY}`);
   path.setAttribute('stroke-dasharray', `${flight} 2`);
   path.setAttribute('opacity', String(1 - ease(2.66, 2.85)));
   stretch -= .12 * Math.sin(Math.PI * progress(launch - .1, launch));
   if (t >= launch) {
    px = mix(cx, nextX, flight);
    py = mix(cy, nextY, flight) - 113 * unit * arc(flight);
    lean = 10 * Math.sin(flight * 2 * Math.PI);
    stretch += .055 * arc(flight);
   }
  });
  if (t >= 1.88) {
   const toLogo = progress(2.16, 2.89);
   const toPage = progress(3.17, 3.87);
   const perch = ease(2.16, 2.89);
   const settle = ease(3.17, 3.87);
   px = mix(mix(x(765), width / 2 + 103 * logoScale, perch), pipBox.left + pipBox.width / 2, settle);
   py = mix(mix(y(290), centerY - 21 * logoScale, perch) - 99 * unit * arc(toLogo),
    pipBox.top + pipBox.height * .935, settle) - height * .12 * arc(toPage);
   size = mix(mix(196 * unit, 113 * logoScale, perch), pipBox.width, settle);
   lean = -9 * (Math.sin(toLogo * 2 * Math.PI) + Math.sin(toPage * 2 * Math.PI));
   for (const hit of [2.04, 2.89, 3.87]) stretch -= .15 * Math.sin(Math.PI * progress(hit, hit + .17));
  }
  pip.setAttribute('transform', `${translate(px, py)} rotate(${lean}) scale(${size * (1 - stretch * .7)} ${size * (1 + stretch)})`);
  frame = requestAnimationFrame(tick);
 }
 tick(start);
 return () => cancelAnimationFrame(frame);
}
