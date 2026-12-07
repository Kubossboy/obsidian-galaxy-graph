import {Plugin, ItemView, PluginSettingTab, Setting, debounce} from 'obsidian';
import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {EffectComposer} from 'three/examples/jsm/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/examples/jsm/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {OutputPass} from 'three/examples/jsm/postprocessing/OutputPass.js';

const VT = 'galaxy-graph-view';
const COLORS = ['#ffffff', '#7dffb0', '#bfe3ff', '#b79cff', '#ffd27a', '#ff9ecb'];
const PAL = ['#7dffb0', '#9fd0ff', '#c4a3ff', '#ffd27a', '#ff9ecb', '#8ff0ff', '#ffb38a', '#d4ff8a', '#ff8f8f', '#a8b8ff', '#f5f5f5', '#ffe08a'];
const DEF = {color: 0, glow: .75, glowSize: .5, nodeSize: 1.6, links: .6, rings: .1, beads: 500, beadSpeed: 1.5, spin: .6,
  comets: 1, pulse: 1, stars: 1, names: 1, folderColors: 0, quality: 1, groupDepth: 1, showRoot: 1};
const SLIDERS = [['glow', 'Glow', 0, 3, .05], ['glowSize', 'Glow size', 0, 1, .05], ['nodeSize', 'Node size', .3, 4, .05], ['links', 'Links', 0, 2, .05],
  ['rings', 'Rings', 0, .6, .01], ['beads', 'Light beads', 0, 2000, 50], ['beadSpeed', 'Bead speed', 0, 5, .1], ['spin', 'Spin', 0, 3, .05]];
const TOGGLES = [['comets', 'Comets'], ['pulse', 'Pulse'], ['stars', 'Stars'], ['names', 'Názvy složek'], ['folderColors', 'Barvy složek']];
const esc = v => String(v).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

function makeRng(seed) {
  let s = seed % 2147483647 || 1;
  const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
  const gauss = () => { const u = rnd() || 1e-9, v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  return {rnd, gauss};
}

const PT_VS = `attribute float sz;attribute float ph;attribute float hl;attribute vec3 gc;uniform float time,pr,size,pulse,glowSize,dim;varying float vA;varying float vH;varying float vB;varying vec3 vC;
void main(){vB=clamp((sz-2.)/7.,.38,1.);vC=gc;vec4 mv=modelViewMatrix*vec4(position,1.);float p=1.+pulse*.22*sin(time*1.6+ph);
float h=mix(1.,hl,dim);vH=h;gl_PointSize=sz*size*p*(1.+glowSize*1.2)*(300./-mv.z)*pr*(.6+.4*h);vA=clamp(-mv.z/40.,0.,1.);gl_Position=projectionMatrix*mv;}`;
const PT_FS = `uniform vec3 color;uniform float glowSize,useGc;varying float vA;varying float vH;varying float vB;varying vec3 vC;
void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.)discard;float k=1./(1.+glowSize*1.2);
float core=smoothstep(k*.5,0.,d);float halo=exp(-d*d*7.)*.16*glowSize;vec3 c=mix(color,vC,useGc);
gl_FragColor=vec4(mix(c,vec3(1.),.5*core)*(core*.8+halo)*vB*vA*(.12+.88*vH),1.);}`;

class GalaxyView extends ItemView {
  constructor(leaf, plugin) { super(leaf); this.plugin = plugin; this.sel = -1; this.sig = ''; this.cleanups = []; }
  getViewType() { return VT; }
  getDisplayText() { return 'Galaxie poznámek'; }
  getIcon() { return 'orbit'; }
  get S() { return this.plugin.S; }

  async onOpen() {
    const root = this.contentEl;
    root.innerHTML = '';
    root.classList.add('gx-view');
    root.innerHTML = `<canvas class="gx-gl"></canvas><div class="gx-labels"></div><div class="gx-fps">– fps</div><div class="gx-tip"></div>
<div class="gx-chips"><button class="gx-chip" data-a="find">Hledat</button><button class="gx-chip" data-a="reset">Reset view</button><button class="gx-chip" data-a="focus">Focus (F)</button><button class="gx-chip" data-a="reload">Obnovit</button><button class="gx-chip" data-a="cust">Customize</button></div>
<div class="gx-find"><input type="search" placeholder="Hledat poznámku…"><div class="gx-res"></div></div>
<section class="gx-cust"><h4>Customize</h4><div class="gx-row"><label>Barva</label><div class="gx-sws"></div><span></span></div><div class="gx-sl"></div><div class="gx-tgs"></div>
<div class="gx-row"><label>Kvalita</label><div class="gx-seg"><button data-q="0">Fast</button><button data-q="1">High</button><button data-q="2">Max</button></div><span></span></div>
<button class="gx-wide" data-a="def">Reset to default</button></section>
<aside class="gx-sheet"></aside>
<div class="gx-foot"><span class="gx-stats"></span><span class="gx-hint">Tažení otáčí · pravé tlačítko posouvá · kolečko přibližuje · klepni na hvězdu, dvojklik otevře poznámku</span></div>
<div class="gx-empty" style="display:none"></div>`;
    const q = s => root.querySelector(s);
    this.el = {cv: q('.gx-gl'), labels: q('.gx-labels'), fps: q('.gx-fps'), tip: q('.gx-tip'), find: q('.gx-find'), input: q('.gx-find input'), res: q('.gx-res'),
      cust: q('.gx-cust'), sheet: q('.gx-sheet'), stats: q('.gx-stats'), empty: q('.gx-empty'), hint: q('.gx-hint')};
    this.initThree();
    this.bindUi();
    this.rebuild(true);
  }

  on(t, ev, fn, opt) { t.addEventListener(ev, fn, opt); this.cleanups.push(() => t.removeEventListener(ev, fn, opt)); }

  initThree() {
    const cv = this.el.cv;
    this.renderer = new THREE.WebGLRenderer({canvas: cv, antialias: false, powerPreference: 'high-performance'});
    this.renderer.setClearColor(0x000000, 1);
    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(55, 1, 1, 30000);
    this.cam.position.set(0, 5200, 2400);
    this.ctl = new OrbitControls(this.cam, cv);
    Object.assign(this.ctl, {enableDamping: true, dampingFactor: .08, minDistance: 25, maxDistance: 9000, rotateSpeed: .6});
    this.galaxy = new THREE.Group(); this.scene.add(this.galaxy);
    this.U = {time: {value: 0}, color: {value: new THREE.Color(COLORS[this.S.color])}, pr: {value: 1}, size: {value: 1}, glowSize: {value: .5}, pulse: {value: 1},
      links: {value: .6}, dim: {value: 0}, beadSpeed: {value: 1.5}, useGc: {value: 0}};
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d'), r = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(.12, 'rgba(255,255,255,.9)'); r.addColorStop(.3, 'rgba(255,255,255,.25)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 256, 256);
    this.glowTex = new THREE.CanvasTexture(c);
    this.sun = new THREE.Group();
    [[520, .07], [230, .4], [110, 1], [50, 1]].forEach(([s, o]) => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({map: this.glowTex, color: this.U.color.value, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false}));
      sp.scale.set(s, s, 1); this.sun.add(sp);
    });
    this.galaxy.add(this.sun);
    this.buildStars();
    this.ray = new THREE.Raycaster();
    this.clock = new THREE.Clock();
    this.fpsT = 0; this.fpsN = 0; this.tmp = new THREE.Vector3();
    this.setQuality();
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(this.contentEl);
    this.renderer.setAnimationLoop(() => this.frame());
  }

  buildStars() {
    const {rnd, gauss} = makeRng(99);
    const n = 3500, p = new Float32Array(n * 3), s = new Float32Array(n);
    for (let i = 0; i < n; i++) { const v = new THREE.Vector3(gauss(), gauss(), gauss()).normalize().multiplyScalar(6000 + rnd() * 6000); p.set([v.x, v.y, v.z], i * 3); s[i] = rnd() ** 3 * 2.5 + .6; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('s', new THREE.BufferAttribute(s, 1));
    this.starPts = new THREE.Points(g, new THREE.ShaderMaterial({uniforms: this.U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'attribute float s;uniform float pr;varying float vS;void main(){vS=s;vec4 mv=modelViewMatrix*vec4(position,1.);gl_PointSize=s*pr;gl_Position=projectionMatrix*mv;}',
      fragmentShader: 'varying float vS;void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.)discard;gl_FragColor=vec4(vec3(.85,.88,1.)*(1.-d)*min(vS*.2,.55),1.);}'}));
    this.scene.add(this.starPts);
  }

  collect() {
    const app = this.app, S = this.S;
    const files = app.vault.getMarkdownFiles();
    const idx = new Map(), gmap = new Map();
    const N = files.map((f, i) => {
      idx.set(f.path, i);
      const parts = f.path.split('/');
      const g = parts.length > 1 ? parts.slice(0, Math.min(S.groupDepth, parts.length - 1)).join('/') : '(kořen vaultu)';
      if (!gmap.has(g)) gmap.set(g, []);
      gmap.get(g).push(i);
      return {f, name: f.basename, path: f.path, g, deg: 0, c: 0};
    });
    const rl = app.metadataCache.resolvedLinks || {}, seen = new Set(), E = [];
    for (const src in rl) {
      const a = idx.get(src); if (a == null) continue;
      for (const dst in rl[src]) {
        const b = idx.get(dst); if (b == null || a === b) continue;
        const k = a < b ? a * 1e6 + b : b * 1e6 + a; if (seen.has(k)) continue;
        seen.add(k); E.push(a, b); N[a].deg++; N[b].deg++;
      }
    }
    const G = [...gmap.entries()].map(([name, m]) => ({name: name.split('/').pop() || name, full: name, m})).sort((a, b) => b.m.length - a.m.length);
    G.forEach((g, gi) => g.m.forEach(i => N[i].c = gi));
    return {N, G, E, sig: files.length + ':' + E.length + ':' + files.reduce((s, f) => s + f.path.length, 0) + ':' + S.groupDepth};
  }

  disposeGraph() {
    if (!this.graph) return;
    this.galaxy.remove(this.graph);
    this.graph.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    this.graph = null; this.nodePts = null; this.labels = [];
    this.el.labels.innerHTML = '';
  }

  rebuild(force) {
    const d = this.collect();
    if (!force && d.sig === this.sig) return;
    this.sig = d.sig;
    this.disposeGraph();
    this.selectNode(-1);
    Object.assign(this, d);
    const {N, G, E} = this, n = N.length;
    if (!n) { this.el.empty.style.display = ''; this.el.empty.textContent = 'Ve vaultu nejsou žádné poznámky.'; this.el.stats.textContent = ''; return; }
    this.el.empty.style.display = 'none';
    const {rnd, gauss} = makeRng(424242);
    this.adj = Array.from({length: n}, () => []);
    for (let i = 0; i < E.length; i += 2) { this.adj[E[i]].push(E[i + 1]); this.adj[E[i + 1]].push(E[i]); }
    // order: folders by size, inside by link count; fill rings from the centre out, capacity ~ circumference
    const order = [];
    G.forEach(g => [...g.m].sort((a, b) => N[b].deg - N[a].deg).forEach(i => order.push(i)));
    const RINGS = Math.max(3, Math.min(22, Math.round(Math.sqrt(n) * .8)));
    const gap = 44, r0 = 120, radii = [];
    for (let k = 0; k < RINGS; k++) radii.push(r0 + k * gap);
    const tot = radii.reduce((a, b) => a + b, 0);
    const caps = radii.map(r => Math.max(1, Math.round(r / tot * n)));
    let diff = n - caps.reduce((a, b) => a + b, 0); caps[RINGS - 1] = Math.max(1, caps[RINGS - 1] + diff);
    this.Rmax = radii[RINGS - 1];
    const tilts = radii.map(() => new THREE.Euler(gauss() * .07, 0, gauss() * .07));
    this.pos = new Float32Array(n * 3);
    const sz = new Float32Array(n), ph = new Float32Array(n), hl = new Float32Array(n).fill(1), gc = new Float32Array(n * 3);
    const segs = G.map(() => new Map());
    let o = 0;
    const col = new THREE.Color();
    for (let k = 0; k < RINGS && o < n; k++) {
      const cap = Math.min(caps[k], n - o), off = rnd() * 6.283;
      for (let j = 0; j < cap; j++, o++) {
        const i = order[o], a = off + j / cap * 6.283 + gauss() * .004, R = radii[k] + gauss() * 4;
        const v = new THREE.Vector3(Math.cos(a) * R, gauss() * 5, Math.sin(a) * R).applyEuler(tilts[k]);
        this.pos.set([v.x, v.y, v.z], i * 3);
        sz[i] = 2.4 + Math.log2(1 + N[i].deg) * 1.6; ph[i] = rnd() * 6.283;
        col.set(PAL[N[i].c % PAL.length]); gc.set([col.r, col.g, col.b], i * 3);
        const sg = segs[N[i].c]; if (!sg.has(k)) sg.set(k, []); sg.get(k).push(i);
      }
    }
    const graph = this.graph = new THREE.Group();
    let g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('sz', new THREE.BufferAttribute(sz, 1));
    g.setAttribute('ph', new THREE.BufferAttribute(ph, 1)); g.setAttribute('gc', new THREE.BufferAttribute(gc, 3));
    this.hlAttr = new THREE.BufferAttribute(hl, 1); g.setAttribute('hl', this.hlAttr);
    this.nodePts = new THREE.Points(g, new THREE.ShaderMaterial({uniforms: this.U, vertexShader: PT_VS, fragmentShader: PT_FS, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true}));
    graph.add(this.nodePts);
    // links, long chords fade
    const lp = new Float32Array(E.length * 3), la = new Float32Array(E.length).fill(1), lw = new Float32Array(E.length);
    const P = this.pos;
    for (let i = 0; i < E.length; i++) lp.set(P.subarray(E[i] * 3, E[i] * 3 + 3), i * 3);
    for (let i = 0; i < E.length; i += 2) { const a = E[i] * 3, b = E[i + 1] * 3, L = Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]); lw[i] = lw[i + 1] = Math.min(1, Math.max(.1, 110 / L)); }
    this.linkGeo = new THREE.BufferGeometry();
    this.linkGeo.setAttribute('position', new THREE.BufferAttribute(lp, 3)); this.linkGeo.setAttribute('la', new THREE.BufferAttribute(la, 1)); this.linkGeo.setAttribute('lw', new THREE.BufferAttribute(lw, 1));
    graph.add(new THREE.LineSegments(this.linkGeo, new THREE.ShaderMaterial({uniforms: this.U, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
      vertexShader: 'attribute float la;attribute float lw;varying float vA;uniform float dim;void main(){vA=mix(lw,la,dim);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'uniform vec3 color;uniform float links,dim;varying float vA;void main(){gl_FragColor=vec4(color*links*.12*vA*(1.+dim*vA*3.),1.);}'})));
    // beads
    const B = 2000, ba = new Float32Array(B * 3), bb = new Float32Array(B * 3), bp = new Float32Array(B * 2);
    if (E.length) for (let i = 0; i < B; i++) {
      const e = Math.floor(rnd() * E.length / 2) * 2, s = rnd() < .5 ? 0 : 1;
      ba.set(P.subarray(E[e + s] * 3, E[e + s] * 3 + 3), i * 3); bb.set(P.subarray(E[e + 1 - s] * 3, E[e + 1 - s] * 3 + 3), i * 3); bp[i * 2] = rnd(); bp[i * 2 + 1] = .6 + rnd() * .8;
    }
    g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(ba, 3)); g.setAttribute('b', new THREE.BufferAttribute(bb, 3)); g.setAttribute('p', new THREE.BufferAttribute(bp, 2));
    this.beadPts = new THREE.Points(g, new THREE.ShaderMaterial({uniforms: this.U, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
      vertexShader: 'attribute vec3 b;attribute vec2 p;uniform float time,pr,beadSpeed;varying float vF;void main(){float L=max(length(b-position),1.);float f=fract(p.x+time*beadSpeed*p.y*18./L);vF=sin(f*3.14159);vec4 mv=modelViewMatrix*vec4(mix(position,b,f),1.);gl_PointSize=4.*pr*(300./-mv.z);gl_Position=projectionMatrix*mv;}',
      fragmentShader: 'uniform vec3 color;varying float vF;void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.)discard;gl_FragColor=vec4(mix(color,vec3(1.),.6)*exp(-d*d*5.)*vF,1.);}'}));
    this.beadPts.visible = E.length > 0;
    graph.add(this.beadPts);
    // rings
    this.ringGroup = new THREE.Group();
    radii.forEach((R, k) => {
      const pts = []; for (let j = 0; j <= 160; j++) { const a = j / 160 * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * R, 0, Math.sin(a) * R)); }
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({color: this.U.color.value, transparent: true, opacity: this.S.rings, blending: THREE.AdditiveBlending, depthWrite: false}));
      l.rotation.copy(tilts[k]); this.ringGroup.add(l);
    });
    graph.add(this.ringGroup);
    // comets scaled to the galaxy
    const CN = 7, TL = 70, cp = new Float32Array(CN * TL * 3), co = new Float32Array(CN * TL * 4);
    for (let c = 0; c < CN; c++) {
      const r = this.Rmax * (.55 + rnd() * .9), inc = gauss() * .5, om = rnd() * 6.28, phs = rnd() * 6.28, spd = (.05 + rnd() * .07) * (rnd() < .5 ? -1 : 1), ecc = .55 + rnd() * .4;
      for (let t = 0; t < TL; t++) { const i = c * TL + t; co.set([r, inc, om, phs], i * 4); cp.set([t, spd, ecc], i * 3); }
    }
    g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(cp, 3)); g.setAttribute('o', new THREE.BufferAttribute(co, 4));
    this.cometPts = new THREE.Points(g, new THREE.ShaderMaterial({uniforms: this.U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'attribute vec4 o;uniform float time,pr;varying float vT;void main(){float t=position.x,spd=position.y,ecc=position.z;float a=o.w+time*spd-sign(spd)*t*.006;vec3 p=vec3(cos(a)*o.x,0.,sin(a)*o.x*ecc);float ci=cos(o.y),si=sin(o.y);p=vec3(p.x,p.y*ci-p.z*si,p.y*si+p.z*ci);float cw=cos(o.z),sw=sin(o.z);p=vec3(p.x*cw+p.z*sw,p.y,-p.x*sw+p.z*cw);vT=1.-t/70.;vec4 mv=modelViewMatrix*vec4(p,1.);gl_PointSize=(t<1.?9.:3.5*vT+1.)*pr*(300./-mv.z);gl_Position=projectionMatrix*mv;}',
      fragmentShader: 'uniform vec3 color;varying float vT;void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.)discard;gl_FragColor=vec4(mix(color,vec3(1.),.7)*exp(-d*d*4.)*vT*vT,1.);}'}));
    graph.add(this.cometPts);
    this.galaxy.add(graph);
    const sunS = Math.max(.35, Math.min(1, this.Rmax / 1000));
    this.sun.scale.setScalar(sunS);
    // folder labels: at the middle member of each folder's largest ring segment
    this.labels = G.slice(0, 24).map((gr, gi) => {
      let best = []; segs[gi].forEach(v => { if (v.length > best.length) best = v; });
      const e = document.createElement('div'); e.className = 'gx-lb';
      e.innerHTML = esc(gr.name) + '<small>' + gr.m.length + ' poznámek</small>';
      this.el.labels.appendChild(e);
      return {e, gi, node: best[best.length >> 1]};
    }).filter(l => l.node != null);
    this.el.stats.textContent = n.toLocaleString('cs') + ' poznámek · ' + RINGS + ' prstenců · ' + (E.length / 2).toLocaleString('cs') + ' odkazů · ' + G.length + ' složek';
    this.apply();
    if (force) this.fly(new THREE.Vector3(0, 0, 0), this.fitD());
  }

  setQuality() {
    const q = this.S.quality;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q === 0 ? 1 : q === 1 ? 1.5 : 2));
    this.U.pr.value = this.renderer.getPixelRatio();
    if (this.composer) { this.composer.dispose(); this.composer = null; this.bloom = null; }
    if (q > 0) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.cam));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), this.S.glow, .4, .3);
      this.composer.addPass(this.bloom); this.composer.addPass(new OutputPass());
    }
    this.resize();
  }

  resize() {
    const w = this.contentEl.clientWidth, h = this.contentEl.clientHeight;
    if (!w || !h) return;
    this.contentEl.classList.toggle('narrow', w < 700);
    this.renderer.setSize(w, h, false);
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
    if (this.composer) { this.composer.setPixelRatio(this.renderer.getPixelRatio()); this.composer.setSize(w, h); }
  }

  fitD() {
    const w = this.contentEl.clientWidth || 800, h = this.contentEl.clientHeight || 600, tf = Math.tan(27.5 * Math.PI / 180);
    const R = (this.Rmax || 600) + 80;
    return Math.min(8000, Math.max(R * 1.6, R * 1.15 / (tf * Math.min(w / h, 1.6))));
  }

  apply() {
    const S = this.S, U = this.U;
    U.color.value.set(COLORS[S.color]); U.size.value = S.nodeSize; U.glowSize.value = S.glowSize; U.pulse.value = S.pulse ? 1 : 0;
    U.links.value = S.links; U.beadSpeed.value = S.beadSpeed; U.useGc.value = S.folderColors ? 1 : 0;
    if (this.bloom) this.bloom.strength = S.glow;
    if (this.beadPts) this.beadPts.geometry.setDrawRange(0, S.beads);
    if (this.cometPts) this.cometPts.visible = !!S.comets;
    this.starPts.visible = !!S.stars;
    if (this.ringGroup) this.ringGroup.children.forEach(l => { l.material.opacity = S.rings; l.visible = S.rings > .005; });
    this.el.labels.style.display = S.names ? '' : 'none';
    this.labels && this.labels.forEach(l => { l.e.style.color = S.folderColors ? PAL[l.gi % PAL.length] : ''; });
  }

  panel() {
    const S = this.S, c = this.el.cust;
    c.querySelector('.gx-sws').innerHTML = COLORS.map((x, i) => '<button class="gx-sw' + (i === S.color ? ' on' : '') + '" style="background:' + x + '" data-i="' + i + '" aria-label="Barva ' + (i + 1) + '"></button>').join('');
    c.querySelector('.gx-sl').innerHTML = SLIDERS.map(([k, l, a, b, st]) => '<div class="gx-row"><label>' + l + '</label><input type="range" data-k="' + k + '" min="' + a + '" max="' + b + '" step="' + st + '" value="' + S[k] + '"><output>' + (+S[k]).toFixed(st < 1 ? 2 : 0) + '</output></div>').join('');
    c.querySelector('.gx-tgs').innerHTML = TOGGLES.map(([k, l]) => '<div class="gx-row"><label>' + l + '</label><button class="gx-tg' + (S[k] ? ' on' : '') + '" data-k="' + k + '">' + (S[k] ? 'On' : 'Off') + '</button><span></span></div>').join('');
    c.querySelectorAll('.gx-seg button').forEach(b => b.classList.toggle('on', +b.dataset.q === S.quality));
  }

  bindUi() {
    const el = this.el, root = this.contentEl;
    this.panel();
    this.on(el.cust, 'input', e => {
      const k = e.target.dataset && e.target.dataset.k; if (!k || e.target.type !== 'range') return;
      const st = SLIDERS.find(s => s[0] === k)[4];
      this.S[k] = +e.target.value; e.target.nextElementSibling.textContent = this.S[k].toFixed(st < 1 ? 2 : 0);
      this.apply(); this.plugin.saveSoon();
    });
    this.on(el.cust, 'click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.classList.contains('gx-sw')) this.S.color = +b.dataset.i;
      else if (b.classList.contains('gx-tg')) this.S[b.dataset.k] = this.S[b.dataset.k] ? 0 : 1;
      else if (b.dataset.q != null) { this.S.quality = +b.dataset.q; this.setQuality(); }
      else if (b.dataset.a === 'def') { const keep = this.S.groupDepth; Object.assign(this.S, DEF, {groupDepth: keep}); this.setQuality(); }
      else return;
      this.apply(); this.panel(); this.plugin.saveSoon();
    });
    this.on(root.querySelector('.gx-chips'), 'click', e => {
      const b = e.target.closest('button'); if (!b) return;
      const a = b.dataset.a;
      if (a === 'cust') { el.find.classList.remove('on'); el.cust.classList.toggle('on'); b.classList.toggle('on', el.cust.classList.contains('on')); }
      if (a === 'find') { el.cust.classList.remove('on'); root.querySelector('[data-a=cust]').classList.remove('on'); el.find.classList.toggle('on'); if (el.find.classList.contains('on')) el.input.focus(); }
      if (a === 'reset') this.reset();
      if (a === 'focus') this.focus();
      if (a === 'reload') this.rebuild(true);
    });
    this.on(el.input, 'input', () => {
      const q = el.input.value.trim().toLowerCase();
      if (q.length < 2 || !this.N) { el.res.innerHTML = ''; return; }
      const hits = [];
      for (let i = 0; i < this.N.length && hits.length < 80; i++) if (this.N[i].path.toLowerCase().includes(q)) hits.push(i);
      hits.sort((a, b) => (this.N[a].name.toLowerCase().startsWith(q) ? 0 : 1) - (this.N[b].name.toLowerCase().startsWith(q) ? 0 : 1) || this.N[b].deg - this.N[a].deg);
      el.res.innerHTML = hits.length ? hits.slice(0, 12).map(i => '<button data-i="' + i + '">' + esc(this.N[i].name) + '<small>' + esc(this.N[i].path) + '</small></button>').join('') : '<button disabled>Nic nenalezeno</button>';
    });
    this.on(el.res, 'click', e => {
      const b = e.target.closest('button[data-i]'); if (!b) return;
      el.find.classList.remove('on'); this.pick(+b.dataset.i);
    });
    this.on(el.sheet, 'click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.a === 'close') this.selectNode(-1);
      if (b.dataset.a === 'open' && this.sel >= 0) this.openNote(this.sel);
      if (b.dataset.i != null) this.pick(+b.dataset.i);
    });
    const cv = el.cv; let down = null, last = 0;
    this.on(cv, 'pointerdown', e => { down = [e.clientX, e.clientY]; this.fl = null; });
    this.on(cv, 'pointerup', e => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) { down = null; return; }
      down = null;
      const i = this.hit(e);
      const now = performance.now();
      if (i >= 0 && i === this.sel && now - last < 450) this.openNote(i);
      else if (i >= 0) { this.selectNode(i); if (this.contentEl.classList.contains('narrow')) this.fly(this.worldOf(i), 200, i); }
      else if (this.sel >= 0) this.selectNode(-1);
      last = now;
    });
    let hv = 0;
    this.on(cv, 'pointermove', e => {
      if (e.pointerType !== 'mouse' || e.buttons) { el.tip.style.display = 'none'; return; }
      const now = performance.now(); if (now - hv < 60) return; hv = now;
      const i = this.hit(e);
      if (i < 0) { el.tip.style.display = 'none'; cv.style.cursor = ''; return; }
      const r = this.contentEl.getBoundingClientRect();
      el.tip.textContent = this.N[i].name; el.tip.style.display = 'block'; cv.style.cursor = 'pointer';
      el.tip.style.left = (e.clientX - r.left + 14) + 'px'; el.tip.style.top = (e.clientY - r.top + 10) + 'px';
    });
    this.on(cv, 'pointerleave', () => { el.tip.style.display = 'none'; });
    this.on(root, 'keydown', e => {
      if (e.target.tagName === 'INPUT') return;
      if (e.key === 'f' || e.key === 'F') this.focus();
      if (e.key === 'Escape') { this.selectNode(-1); el.find.classList.remove('on'); el.cust.classList.remove('on'); }
    });
    root.tabIndex = 0;
  }

  hit(e) {
    if (!this.nodePts) return -1;
    const r = this.el.cv.getBoundingClientRect();
    const m = new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(m, this.cam);
    this.ray.params.Points.threshold = Math.max(2, this.cam.position.distanceTo(this.ctl.target) * .012);
    const h = this.ray.intersectObject(this.nodePts);
    if (!h.length) return -1;
    h.sort((a, b) => a.distanceToRay - b.distanceToRay);
    return h[0].index;
  }

  pick(i) { this.selectNode(i); this.fly(this.worldOf(i), 160, i); }
  worldOf(i) { return new THREE.Vector3(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]).applyMatrix4(this.galaxy.matrixWorld); }
  fly(target, dist, node) {
    const p0 = this.cam.position.clone(), q0 = this.ctl.target.clone(), dir = p0.clone().sub(q0).normalize();
    if (!isFinite(dir.x)) dir.set(0, .9, .4).normalize();
    this.fl = {t0: performance.now(), dur: 900, p0, q0, p1: target.clone().addScaledVector(dir, dist), q1: target.clone(), dir, dist, node};
  }
  reset() { this.selectNode(-1); this.fly(new THREE.Vector3(0, 0, 0), this.fitD()); }
  focus() { if (this.sel >= 0) this.fly(this.worldOf(this.sel), 140, this.sel); else this.reset(); }

  async openNote(i) {
    const f = this.N[i] && this.N[i].f; if (!f) return;
    const leaf = this.app.workspace.getLeaf('tab');
    await leaf.openFile(f);
  }

  selectNode(i) {
    this.sel = i;
    const sheet = this.el.sheet;
    if (!this.nodePts) { sheet.classList.remove('on'); return; }
    const h = this.hlAttr.array, la = this.linkGeo.attributes.la.array, N = this.N, E = this.E;
    if (i < 0) { this.U.dim.value = 0; sheet.classList.remove('on'); this.cam.clearViewOffset(); return; }
    const w = this.contentEl.clientWidth, hh = this.contentEl.clientHeight;
    if (this.contentEl.classList.contains('narrow')) this.cam.setViewOffset(w, hh, 0, hh * .24, w, hh); else this.cam.clearViewOffset();
    const nb = new Set(this.adj[i]);
    for (let k = 0; k < h.length; k++) h[k] = k === i ? 1.6 : nb.has(k) ? 1 : N[k].c === N[i].c ? .4 : .1;
    for (let k = 0; k < E.length; k += 2) { const on = E[k] === i || E[k + 1] === i ? 1 : 0; la[k] = la[k + 1] = on; }
    this.hlAttr.needsUpdate = true; this.linkGeo.attributes.la.needsUpdate = true; this.U.dim.value = 1;
    const m = N[i], nbs = [...nb].sort((a, b) => N[b].deg - N[a].deg).slice(0, 30);
    sheet.innerHTML = '<div class="gx-sh"><h3>' + esc(m.name) + '</h3><button class="gx-x" data-a="close" aria-label="Zavřít">✕</button></div>' +
      '<p class="gx-meta">' + esc(m.path) + ' · ' + m.deg + ' odkazů</p><button class="gx-open" data-a="open">Otevřít poznámku</button>' +
      '<h5>Propojené poznámky (' + nb.size + ')</h5><ul class="gx-lst">' +
      (nbs.map(k => '<li><button data-i="' + k + '"><span>' + esc(N[k].name) + '</span><b>' + N[k].deg + '</b><small>' + esc(N[k].path) + '</small></button></li>').join('') || '<li class="gx-meta">Žádné odkazy.</li>') + '</ul>';
    sheet.classList.add('on'); sheet.scrollTop = 0;
  }

  frame() {
    const dt = Math.min(this.clock.getDelta(), .05);
    if (!this.contentEl.offsetParent || !this.contentEl.clientWidth) return;
    const S = this.S, cam = this.cam, ctl = this.ctl;
    this.U.time.value += dt;
    this.galaxy.rotation.y += dt * S.spin * .06;
    const fl = this.fl;
    if (fl) {
      const k = Math.min(1, (performance.now() - fl.t0) / fl.dur), e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      if (fl.node != null) { fl.q1.copy(this.worldOf(fl.node)); fl.p1.copy(fl.q1).addScaledVector(fl.dir, fl.dist); }
      cam.position.lerpVectors(fl.p0, fl.p1, e); ctl.target.lerpVectors(fl.q0, fl.q1, e);
      if (k >= 1) this.fl = null;
    } else if (this.sel >= 0 && S.spin > 0) {
      const d = this.worldOf(this.sel).sub(ctl.target);
      if (d.length() < 400) { ctl.target.add(d); cam.position.add(d); }
    }
    ctl.update();
    if (S.names && this.labels && this.labels.length) {
      const w = this.contentEl.clientWidth, h = this.contentEl.clientHeight, bx = [], t = this.tmp;
      for (const l of this.labels) {
        t.copy(this.worldOf(l.node)); const dd = t.distanceTo(cam.position); t.project(cam);
        if (t.z > 1 || Math.abs(t.x) > 1.1 || Math.abs(t.y) > 1.1) { l.e.style.opacity = 0; continue; }
        const sx = (t.x * .5 + .5) * w, sy = (-t.y * .5 + .5) * h + 12;
        if (bx.some(b => Math.abs(b[0] - sx) < 95 && Math.abs(b[1] - sy) < 30)) { l.e.style.opacity = 0; continue; }
        bx.push([sx, sy]);
        l.e.style.opacity = this.sel >= 0 ? (this.N[this.sel].c === l.gi ? 1 : .25) : Math.max(.3, Math.min(1, this.fitD() * 1.4 / dd));
        l.e.style.transform = 'translate(' + sx + 'px,' + sy + 'px) translate(-50%,0)';
      }
    }
    if (this.composer) this.composer.render(dt); else this.renderer.render(this.scene, cam);
    this.fpsN++; this.fpsT += dt;
    if (this.fpsT > .5) { this.el.fps.textContent = Math.round(this.fpsN / this.fpsT) + ' fps'; this.fpsN = 0; this.fpsT = 0; }
  }

  async onClose() {
    if (this.renderer) this.renderer.setAnimationLoop(null);
    if (this.ro) this.ro.disconnect();
    this.cleanups.forEach(f => f()); this.cleanups = [];
    this.disposeGraph();
    if (this.ctl) this.ctl.dispose();
    if (this.composer) this.composer.dispose();
    if (this.scene) this.scene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    if (this.glowTex) this.glowTex.dispose();
    if (this.renderer) { this.renderer.dispose(); this.renderer.forceContextLoss(); }
  }
}

class GalaxySettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const c = this.containerEl; c.empty();
    new Setting(c).setName('Hloubka složek').setDesc('1 = každá složka v kořeni vaultu je jedna skupina. 2 = i podsložky.')
      .addSlider(s => s.setLimits(1, 4, 1).setValue(this.plugin.S.groupDepth).setDynamicTooltip().onChange(async v => { this.plugin.S.groupDepth = v; await this.plugin.saveData(this.plugin.S); this.plugin.refreshAll(true); }));
    new Setting(c).setName('Vzhled').setDesc('Barvy, záře, kuličky, komety a kvalitu nastavíš přímo v galaxii tlačítkem Customize.');
  }
}

export default class GalaxyPlugin extends Plugin {
  async onload() {
    this.S = Object.assign({}, DEF, await this.loadData());
    this.saveSoon = debounce(() => this.saveData(this.S), 600, true);
    this.registerView(VT, leaf => new GalaxyView(leaf, this));
    this.addRibbonIcon('orbit', 'Galaxie poznámek', () => this.activate());
    this.addCommand({id: 'open', name: 'Otevřít galaxii poznámek', callback: () => this.activate()});
    this.addSettingTab(new GalaxySettings(this.app, this));
    const soon = debounce(() => this.refreshAll(false), 1500, true);
    this.registerEvent(this.app.metadataCache.on('resolved', soon));
    this.registerEvent(this.app.vault.on('rename', soon));
    this.registerEvent(this.app.vault.on('delete', soon));
  }
  views() { return this.app.workspace.getLeavesOfType(VT).map(l => l.view).filter(v => v instanceof GalaxyView); }
  refreshAll(force) { this.views().forEach(v => v.rebuild(force)); }
  async activate() {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VT)[0];
    if (!leaf) { leaf = ws.getLeaf('tab'); await leaf.setViewState({type: VT, active: true}); }
    ws.revealLeaf(leaf);
  }
}
