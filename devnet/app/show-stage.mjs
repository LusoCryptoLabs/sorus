// The stage of the proof show: camera, far scenery, the cell, the real tree, the light and the
// card of 32 tiles. show.mjs decides what happens; nothing here knows about hashes.
import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { bit, forks, unhex } from './prove.mjs'

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), mix = (a, b, t) => a + (b - a) * t, cl = x => Math.max(0, Math.min(1, x))
export const HOT = new THREE.Color('#ff3b30'), OK = new THREE.Color('#1fe08a'), INK = new THREE.Color('#fff4e6')
export const calm = matchMedia('(prefers-reduced-motion: reduce)').matches

const canvas = document.getElementById('gl')
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }) // throws without WebGL
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.1
const scene = new THREE.Scene(); scene.background = new THREE.Color('#08070a')
export const cam = new THREE.PerspectiveCamera(45, 1, .05, 120)
const look = V(), composer = new EffectComposer(renderer), bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), .85, .75, .95)
composer.addPass(new RenderPass(scene, cam)); composer.addPass(bloom); composer.addPass(new OutputPass())
export const U = { uTime: { value: 0 }, uWave: { value: -9 }, uWin: { value: OK.clone() }, uPx: { value: 1 } } // shared by everything that glows
const WAVE = `uniform float uTime,uWave;uniform vec3 uWin;
vec3 swept(vec3 c,float d){float k=smoothstep(uWave,uWave-1.2,d);float crest=exp(-pow((d-uWave)*1.5,2.));return mix(c,uWin*dot(c,vec3(.45))*1.7,k)+uWin*crest*.8;}`
const glow = (vertexShader, fragment, more = {}, o = {}) => new THREE.ShaderMaterial({ uniforms: { ...U, ...more }, vertexShader, fragmentShader: WAVE + fragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, ...o })

// ---- where the forks go: every branch gets its share of a sphere ----
function spread(root, stray = 0) {
  const count = n => (n.c = n.bit === undefined ? 1 : count(n.l) + count(n.r)), all = count(root), leaves = []
  const put = (n, u0, u1, v0, v1) => {
    const jit = k => (Math.random() - .5) * k * stray, u = (u0 + u1) / 2 + jit(u1 - u0), z = 1 - (v0 + v1) - jit(v1 - v0), r = Math.sqrt(1 - z * z), a = u * Math.PI * 2
    const k = n.c === all ? 0 : (1 - Math.log(n.c) / Math.log(all)) ** .75
    n.p = V(Math.cos(a) * r, z, Math.sin(a) * r).multiplyScalar(k)
    if (n.bit === undefined) return leaves.push(n)
    const s = n.l.c / n.c
    if ((u1 - u0) * Math.PI * 2 * r > (v1 - v0) * 2) { const m = mix(u0, u1, s); put(n.l, u0, m, v0, v1); put(n.r, m, u1, v0, v1) }
    else { const m = mix(v0, v1, s); put(n.l, u0, u1, v0, m); put(n.r, u0, u1, m, v1) }
  }
  put(root, 0, 1, .04, .96); return leaves
}
const arc = (a, b) => new THREE.QuadraticBezierCurve3(a.clone(), a.clone().lerp(b, .5).setLength(mix(a.length(), b.length(), .38)), b.clone())

// ---- scenery: a far tree of random keys, and dust ----
export const world = new THREE.Group(); scene.add(world)
const POINT = `attribute float s;attribute vec3 c;varying vec3 vC;varying float vD;uniform float uPx,uTime;void main(){vC=c;vD=length(position);vec4 m=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*m;float tw=.75+.25*sin(uTime*1.7+position.x*9.+position.y*7.);gl_PointSize=clamp(s*tw*uPx/-m.z,1.,100.*uPx);vC*=smoothstep(1.2,4.,-m.z);}`
const DISC = `varying vec3 vC;varying float vD;void main(){float d=length(gl_PointCoord-.5)*2.;float a=pow(max(0.,1.-d),2.2);gl_FragColor=vec4(swept(vC,vD)*a,a);}`
function points(list, size, colour) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(list.flatMap(p => [p.x, p.y, p.z]), 3))
  g.setAttribute('s', new THREE.Float32BufferAttribute(list.map(size), 1)); g.setAttribute('c', new THREE.Float32BufferAttribute(list.flatMap((p, i) => colour(p, i).toArray()), 3))
  return new THREE.Points(g, glow(POINT, DISC))
}
{
  const FAR = 9.5, n = innerWidth < 700 ? 2600 : 3800, root = forks(Array.from({ length: n }, () => crypto.getRandomValues(new Uint8Array(32)))), leaves = spread(root, .75), pos = [], col = []
  const shade = r => new THREE.Color().setHSL((.985 + r * .13) % 1, .95, mix(.5, .62, r)).multiplyScalar(mix(.05, .5, cl((r - .3) * 1.5))) // ember near the cell, gold at the rim
  const lines = node => { if (node.bit === undefined) return; for (const ch of [node.l, node.r]) { const c = arc(ch.p, node.p).getPoints(3); for (let i = 0; i < 3; i++) for (const p of [c[i], c[i + 1]]) { pos.push(p.x * FAR, p.y * FAR, p.z * FAR); col.push(...shade(p.length()).toArray()) } lines(ch) } }
  lines(root)
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('c', new THREE.Float32BufferAttribute(col, 3))
  world.add(new THREE.LineSegments(g, glow('attribute vec3 c;varying vec3 vC;varying float vD,vN;void main(){vC=c;vD=length(position);vec4 m=modelViewMatrix*vec4(position,1.);vN=smoothstep(5.,11.,-m.z);gl_Position=projectionMatrix*m;}', 'varying vec3 vC;varying float vD,vN;void main(){gl_FragColor=vec4(swept(vC,vD)*vN,1.);}')))
  world.add(points(leaves.map(l => l.p.clone().multiplyScalar(FAR)), () => mix(70, 420, Math.random() ** 5), () => new THREE.Color().setHSL(.02 + Math.random() * .11, 1, .62).multiplyScalar(.9)))
  world.add(points(Array.from({ length: 500 }, () => V().randomDirection().multiplyScalar(mix(12, 40, Math.random()))), () => 50, () => new THREE.Color('#8d86a8').multiplyScalar(.5)))
}

// ---- the cell ----
const cell = new THREE.Group(); scene.add(cell)
export const core = { uCol: { value: HOT.clone() }, uPow: { value: 1 } }
{
  const box = new THREE.BoxGeometry(.62, .62, .62)
  cell.add(new THREE.Mesh(box, glow('varying vec3 vN,vV;void main(){vN=normalize(normalMatrix*normal);vec4 m=modelViewMatrix*vec4(position,1.);vV=normalize(-m.xyz);gl_Position=projectionMatrix*m;}', 'uniform vec3 uCol;uniform float uPow;varying vec3 vN,vV;void main(){float f=pow(1.-abs(dot(vN,vV)),1.6);gl_FragColor=vec4(uCol*(.35+f*2.)*uPow,1.);}', core, { side: THREE.DoubleSide })))
  for (const s of [1, 1.55]) { const e = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: s > 1 ? .5 : 1, blending: THREE.AdditiveBlending })); e.scale.setScalar(s); e.userData.spin = s > 1; cell.add(e) }
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(9, 9), glow('varying vec2 vU;void main(){vU=uv-.5;vec4 m=modelViewMatrix*vec4(0.,0.,0.,1.);m.xy+=position.xy;gl_Position=projectionMatrix*m;}', 'uniform vec3 uCol;uniform float uPow;varying vec2 vU;void main(){float d=length(vU)*2.;float a=pow(max(0.,1.-d),3.);float ray=.7+.3*sin(atan(vU.y,vU.x)*8.+uTime*.5);gl_FragColor=vec4(uCol*a*ray*.5*min(uPow,2.2),1.);}', core)))
}

// ---- the real tree ----
const NEAR = 3.4, real = new THREE.Group(); world.add(real)
export const tree = { path: [], neighbours: [], leaf: V() }
const TUBE = 'varying float vK,vD;void main(){vK=uv.x;vD=length(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}'
function tube(a, b, r, colour, uP, base = 0) {
  return new THREE.Mesh(new THREE.TubeGeometry(arc(a, b), 24, r, 6), glow(TUBE, 'uniform float uP,uBase;uniform vec3 uC;varying float vK,vD;void main(){float on=step(vK,uP)*step(.001,uP);float tip=exp(-pow((vK-uP)*9.,2.))*step(.001,uP);gl_FragColor=vec4(swept(uC*(uBase+on*.7),vD)+uC*tip*.9,1.);}', { uP, uC: { value: colour }, uBase: { value: base } }))
}
/** Builds the tree of these keys and marks the way from `key` to the cell. */
export function plant(keys, key) {
  for (const o of [...real.children]) { o.geometry.dispose(); o.material.dispose(); real.remove(o) }
  const root = forks(keys), leaves = spread(root)
  const scale = n => { n.p.multiplyScalar(NEAR); if (n.bit !== undefined) { scale(n.l); scale(n.r) } }; scale(root)
  const nodes = []; for (let n = root; ;) { nodes.unshift(n); if (n.bit === undefined) break; n = bit(key, n.bit) ? n.r : n.l }
  const mine = new Set(nodes)
  const dim = n => { if (n.bit === undefined) return; for (const c of [n.l, n.r]) { if (!(mine.has(c) && mine.has(n))) real.add(tube(c.p, n.p, .016, INK, { value: 0 }, .32)); dim(c) } }; dim(root)
  tree.path = nodes.slice(0, -1).map((a, i) => { const uP = { value: 0 }, colour = HOT.clone(); real.add(tube(a.p, nodes[i + 1].p, .026, colour, uP, .3)); return { curve: arc(a.p, nodes[i + 1].p), uP, colour } })
  tree.neighbours = nodes.slice(0, -1).map((a, i) => { const up = nodes[i + 1], o = up.l === a ? up.r : up.l, uP = { value: 0 }; real.add(tube(o.p, up.p, .03, INK.clone(), uP)); return { uP } })
  real.add(points(leaves.map(l => l.p), (p, i) => (leaves[i] === nodes[0] ? 330 : 190), () => INK.clone().multiplyScalar(1.1)))
  tree.leaf = nodes[0].p
}

// ---- the light that climbs, with a tail ----
const TAIL = 46
export const spark = points(Array.from({ length: TAIL }, () => V()), i => 1, () => INK.clone()); spark.frustumCulled = false; spark.visible = false; world.add(spark)
for (let i = 0; i < TAIL; i++) spark.geometry.attributes.s.setX(i, 150 * (1 - i / TAIL) ** 1.6 + 8)
spark.move = (p, reset) => { const a = spark.geometry.attributes.position; for (let i = TAIL - 1; i > 0; i--) reset ? a.setXYZ(i, p.x, p.y, p.z) : a.setXYZ(i, a.getX(i - 1), a.getY(i - 1), a.getZ(i - 1)); a.setXYZ(0, p.x, p.y, p.z); a.needsUpdate = true }

// ---- the card: 32 tiles, one for each byte ----
const holder = new THREE.Group(); scene.add(holder)
export const K = { uMap: { value: null }, uBreak: { value: 0 }, uTo: { value: V() }, uTilt: { value: new THREE.Vector2() }, uBad: { value: -1 }, uHeat: { value: 0 }, uRim: { value: new THREE.Color(0, 0, 0) }, uIn: { value: 0 } }
{
  const g = new THREE.InstancedBufferGeometry(), base = new THREE.PlaneGeometry(1 / 8, 1 / 4); g.index = base.index; g.setAttribute('position', base.attributes.position); g.instanceCount = 32
  g.setAttribute('at', new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: 32 }, (_, i) => [(i % 8 + .5) / 8 - .5, .5 - ((i >> 3) + .5) / 4, i]).flat()), 3))
  g.setAttribute('rnd', new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: 128 }, () => Math.random())), 4))
  const m = new THREE.ShaderMaterial({ uniforms: { ...U, ...K }, transparent: true, side: THREE.DoubleSide, depthWrite: false, depthTest: false,
    vertexShader: `attribute vec3 at;attribute vec4 rnd;uniform float uBreak,uTime,uIn;uniform vec3 uTo;varying vec2 vU;varying float vT,vI;
mat3 rot(vec3 a){vec3 s=sin(a),c=cos(a);return mat3(1,0,0,0,c.x,s.x,0,-s.x,c.x)*mat3(c.y,0,-s.y,0,1,0,s.y,0,c.y)*mat3(c.z,s.z,0,-s.z,c.z,0,0,0,1);}
void main(){vU=position.xy+at.xy+.5;vI=at.z;
float t=clamp(uBreak*1.7-rnd.x*.7,0.,1.);vT=t;float burst=sin(min(t*2.,1.)*1.5708),go=smoothstep(.35,1.,t);
vec3 p=rot((rnd.yzw-.5)*9.*burst)*(position*(1.-go*.93));
vec3 o=vec3(at.xy,0.)+vec3((rnd.y-.5)*1.1,(rnd.z-.5)*1.1,(rnd.w-.2)*.9)*burst+vec3(at.xy,0.)*burst*.6;
float a=go*(2.+rnd.y*3.);o.xy=mat2(cos(a),sin(a),-sin(a),cos(a))*o.xy;
vec3 c=mix(o,uTo,go*go);float inn=1.-pow(1.-clamp(uIn*1.6-rnd.x*.6,0.,1.),3.);c+=vec3((rnd.y-.5)*3.,(rnd.z-.5)*3.,-3.)*(1.-inn);
gl_Position=projectionMatrix*modelViewMatrix*vec4(p*inn+c,1.);}`,
    fragmentShader: `uniform sampler2D uMap;uniform vec2 uTilt;uniform float uTime,uBad,uHeat;uniform vec3 uRim;varying vec2 vU;varying float vT,vI;
vec3 hue(float h){return .5+.5*cos(6.2832*(h+vec3(0.,.33,.67)));}
void main(){vec4 t=texture2D(uMap,vU);if(t.a<.02)discard;vec3 c=t.rgb;
float lum=dot(c,vec3(.33));float band=vU.x*.9+vU.y*.7+uTilt.x*1.3-uTilt.y*.9;
float sweep=pow(.5+.5*sin(band*5.+uTime*.9),7.);float fine=.5+.5*sin((vU.x-vU.y)*120.+band*18.);
c*=.74;c+=hue(band*.9+uTime*.05)*(sweep*.34+.035)*(.35+.65*fine)*(.32+lum*.2)*(1.-lum*.75);
vec2 e=abs(vU-.5)*2.;float edge=smoothstep(.975,1.,max(e.x,e.y));c+=(hue(band+uTime*.1)*.9+uRim*2.6)*edge;
float bad=step(abs(vI-uBad),.1);float fl=step(.45,fract(sin(floor(uTime*17.)*12.9)*43758.5));c=mix(c,vec3(1.9,.14,.1)*(.6+.8*fl),bad*.85);
c+=vec3(1.9,.38,.1)*(vT*vT*2.+uHeat)*(edge*2.+lum*1.5+.12+vT*vT);gl_FragColor=vec4(c,t.a);}` })
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 5; holder.add(mesh)
}
export const card = holder.children[0]
/** Lets go of the camera and aims the tiles at a point of the world. */
card.release = p => { holder.userData.free = true; holder.updateMatrixWorld(true); K.uTo.value.copy(card.worldToLocal(p)) }
card.hold = () => { holder.userData.free = false; K.uTo.value.set(0, 0, -2) }
/** Paints an SVG string on the card, with the page's typeface inside. */
card.paint = async svg => {
  const font = new Uint8Array(await (await fetch('/fonts/Archivo-latin-wdth.woff2')).arrayBuffer()); let s = ''; for (let i = 0; i < font.length; i += 8192) s += String.fromCharCode(...font.subarray(i, i + 8192))
  const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace(/<svg ([^>]*)>/, `<svg $1 width="1280" height="1280"><style>@font-face{font-family:Archivo;src:url(data:font/woff2;base64,${btoa(s)});font-weight:100 900}</style>`)); await img.decode()
  const c = document.createElement('canvas'); c.width = c.height = 1280; const x = c.getContext('2d')
  for (let i = 0; i < 3; i++) { x.clearRect(0, 0, 1280, 1280); x.drawImage(img, 0, 0, 1280, 1280); await new Promise(r => setTimeout(r, 50)) } // Safari draws the font only on a later pass
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.premultiplyAlpha = false; K.uMap.value = t
}

// ---- time ----
const jobs = new Set()
export const tween = (ms, f, ease = k => k * k * (3 - 2 * k)) => new Promise(done => { if (calm) { f(1); return done() } jobs.add({ t: 0, ms, f, ease, done }) })
const ptr = { x: 0, y: 0, sx: 0, sy: 0, spin: 0, down: null }
export const show = { busy: false, shake: 0, aim: { cam: V(0, 0, 13), look: V(), k: 2.2 }, home() { this.aim.cam.set(0, 0, 13); this.aim.look.set(0, 0, 0) }, hold() { ptr.spin = world.rotation.y },
  /** Turns the tree so this point of it faces the camera. */
  face(p) { const a = .45 - Math.atan2(p.x, p.z), now = world.rotation.y; ptr.spin = now + Math.atan2(Math.sin(a - now), Math.cos(a - now)); if (calm) world.rotation.y = ptr.spin },
  /** Room for the card, in pixels from the top of the window. */
  fit(top, bottom) { room.top = top; room.bottom = Math.max(top + 120, bottom) } }
addEventListener('pointermove', e => { ptr.x = e.clientX / innerWidth * 2 - 1; ptr.y = e.clientY / innerHeight * 2 - 1; if (ptr.down !== null && !show.busy) { ptr.spin += (e.clientX - ptr.down) * .005; ptr.down = e.clientX } })
canvas.addEventListener('pointerdown', e => { ptr.down = e.clientX }); for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => { ptr.down = null })
const at = { z: 4.2, y: .1, s: 0 }, room = { top: 70, bottom: 500 }; let slow = 0
function size() {
  const dpr = Math.min(devicePixelRatio || 1, slow ? 1.25 : 2); renderer.setPixelRatio(dpr); renderer.setSize(canvas.clientWidth, canvas.clientHeight, false); composer.setPixelRatio(dpr); composer.setSize(canvas.clientWidth, canvas.clientHeight); bloom.setSize(canvas.clientWidth * dpr / 2, canvas.clientHeight * dpr / 2)
  cam.aspect = canvas.clientWidth / canvas.clientHeight; cam.updateProjectionMatrix(); U.uPx.value = canvas.clientHeight * dpr / 900
}
new ResizeObserver(size).observe(canvas); size()
let last = performance.now(), frames = 0, acc = 0
const tmp = V(), jig = V()
function frame(now) {
  const dt = Math.min(.05, (now - last) / 1000); acc += now - last; last = now
  if (++frames === 50) { if (acc / 50 > 30 && slow < 2) { slow++; if (slow === 2) bloom.enabled = false; size() } frames = 0; acc = 0 } // a slow phone drops detail, not the show
  if (!calm) U.uTime.value += dt
  const T = U.uTime.value, w = calm ? 0 : 1, aim = show.aim
  for (const j of [...jobs]) { j.t += dt * 1000; const k = cl(j.t / j.ms); j.f(j.ease(k)); if (k === 1) { jobs.delete(j); j.done() } }
  { const h = 2 * at.z * Math.tan(Math.PI / 8) / canvas.clientHeight, s = Math.min(canvas.clientWidth * .82, (room.bottom - room.top) * .9, 620) * h, y = (canvas.clientHeight - room.top - room.bottom) / 2 * h, e = at.s && !calm ? 1 - Math.exp(-dt * 6) : 1; at.s += (s - at.s) * e; at.y += (y - at.y) * e }
  ptr.sx += (ptr.x - ptr.sx) * dt * 4; ptr.sy += (ptr.y - ptr.sy) * dt * 4
  if (!show.busy) ptr.spin += dt * .05 * w; world.rotation.y += (ptr.spin - world.rotation.y) * Math.min(1, dt * 5)
  cell.rotation.y += w * dt * .5; cell.rotation.x = Math.sin(T * .4) * .35; for (const c of cell.children) if (c.userData.spin) c.rotation.y = -T * .9
  const f = calm ? 1 : 1 - Math.exp(-dt * aim.k); cam.position.lerp(aim.cam, f); look.lerp(aim.look, f)
  show.shake *= Math.exp(-dt * 5); jig.randomDirection().multiplyScalar(calm ? 0 : show.shake * .16); cam.position.add(jig)
  cam.lookAt(tmp.set(look.x + ptr.sx * .25, look.y - ptr.sy * .2, look.z)); cam.updateMatrixWorld()
  if (!holder.userData.free) { holder.position.set(0, at.y, -at.z).applyMatrix4(cam.matrixWorld); holder.quaternion.copy(cam.quaternion) }
  const sway = w * Math.sin(T * .8) * .16
  card.rotation.set(ptr.sy * .32 + w * Math.cos(T * .6) * .07, ptr.sx * .5 + sway, 0); K.uTilt.value.set(ptr.sx + sway * 2, ptr.sy)
  card.scale.setScalar(at.s * (1 + w * Math.sin(T * 1.1) * .008))
  cam.position.sub(jig); composer.render(dt)
}
export function start() {
  cam.position.set(0, 0, calm ? 13 : 26)
  new IntersectionObserver(e => { last = performance.now(); renderer.setAnimationLoop(e.at(-1).isIntersecting ? frame : null) }).observe(canvas) // nothing is drawn out of sight
}
document.addEventListener('visibilitychange', () => { last = performance.now() })
