import React, { useEffect, useRef } from 'react';
import { audioVisualizer } from '../utils/audioVisualizer';
import { usePlayerStore } from '../store/playerStore';
import { useWindowStore } from '../store/windowStore';
import { getCurrentOrbColors, subscribeAccentColor, type OrbColorSet } from '../utils/colorExtractor';
import { triggerHaptic } from '../utils/haptics';

export interface WaveVisualizerOrbProps {
  onTogglePlay: () => void;
  isPlaying: boolean;
  /** Hide central glass button (e.g. when play button is placed next to title) */
  hideCenterButton?: boolean;
  /** Renders full-viewport deep-space nebula + spacetime lens distortion behind Zen Stage */
  showAmbientBackground?: boolean;
  /** Override max container sizing (e.g. larger orb in Zen Stage) */
  className?: string;
  /** Hard-pauses RAF render loop when hidden (e.g. offscreen or scrolled out of view) */
  paused?: boolean;
  /** Throttles FPS (~30fps), resolution (0.85 DPR) and particles (50%) for ambient scroll backdrop */
  lowPowerMode?: boolean;
}

type RGB = [number, number, number];
type ShapeWeights = [number, number, number]; // [favorite: Sphere, discover: Prism, popular: Crown]

interface AuraPalette {
  c1: RGB;
  c2: RGB;
  c3: RGB;
}

const SUB_GAIN = 1.15;
const MID_GAIN = 1.48;
const HIGH_GAIN = 2.10;
const KICK_GATE_MULT = 1.00;
const DROP_GLOW_BOOST = 1.05;

const PALETTES: Record<string, AuraPalette> = {
  active:            { c1: [1.00, 0.23, 0.36], c2: [0.47, 0.16, 0.79], c3: [1.00, 0.48, 0.24] },
  fun:               { c1: [1.00, 0.30, 0.48], c2: [1.00, 0.62, 0.17], c3: [0.78, 0.22, 0.84] },
  calm:              { c1: [0.00, 0.48, 0.96], c2: [0.00, 0.92, 0.82], c3: [0.34, 0.26, 0.86] },
  sad:               { c1: [0.22, 0.36, 0.92], c2: [0.45, 0.22, 0.88], c3: [0.38, 0.72, 0.98] },
  driving:           { c1: [1.00, 0.18, 0.38], c2: [0.47, 0.16, 0.79], c3: [0.00, 0.83, 1.00] },
  'work-background': { c1: [0.12, 0.42, 1.00], c2: [0.00, 0.92, 0.82], c3: [0.45, 0.38, 0.96] },
  workout:           { c1: [1.00, 0.23, 0.36], c2: [1.00, 0.42, 0.21], c3: [0.85, 0.12, 0.54] },
  'wake-up':         { c1: [1.00, 0.48, 0.24], c2: [1.00, 0.29, 0.49], c3: [1.00, 0.82, 0.40] },
  'fall-asleep':     { c1: [0.24, 0.20, 0.68], c2: [0.38, 0.14, 0.74], c3: [0.22, 0.74, 0.97] },
};

const CHARACTER_SHAPES: Record<string, ShapeWeights> = {
  favorite: [1, 0, 0],
  discover: [0, 1, 0],
  popular:  [0, 0, 1],
};

const BAND_RANGES: ReadonlyArray<[number, number]> = [
  [0, 3], [3, 6], [6, 10], [10, 15],
  [15, 21], [21, 29], [29, 39], [39, 51],
  [51, 65], [65, 81], [81, 100], [100, 122],
  [122, 147], [147, 175], [175, 206], [206, 240],
];

const PARTICLE_COUNT = 220;
const HISTORY_LEN = 36;

function blendPalettes(a: AuraPalette, b: AuraPalette, t: number): AuraPalette {
  const mix = (x: number, y: number) => x + (y - x) * t;
  return {
    c1: [mix(a.c1[0], b.c1[0]), mix(a.c1[1], b.c1[1]), mix(a.c1[2], b.c1[2])],
    c2: [mix(a.c2[0], b.c2[0]), mix(a.c2[1], b.c2[1]), mix(a.c2[2], b.c2[2])],
    c3: [mix(a.c3[0], b.c3[0]), mix(a.c3[1], b.c3[1]), mix(a.c3[2], b.c3[2])],
  };
}

const QUAD_VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const BG_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform vec2  u_resolution;
uniform vec2  u_orbCenter;
uniform float u_bgPhase;
uniform float u_subBass;
uniform float u_mid;
uniform float u_vocal;
uniform float u_treble;
uniform float u_kick;
uniform float u_snare;
uniform float u_drop;
uniform float u_intensity;
uniform float u_raveEnergy;
uniform float u_calmBlend;
uniform float u_switchFlash;
uniform vec2  u_pointer;
uniform float u_hover;
uniform vec2  u_shocks[4];
uniform vec3  u_col1;
uniform vec3  u_col2;
uniform vec3  u_col3;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p = m * p * 2.02 + vec2(3.1, 1.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  float aspect = u_resolution.x / max(u_resolution.y, 1.0);
  vec2 p = vec2(v_uv.x * aspect, v_uv.y);
  vec2 center = vec2(u_orbCenter.x * aspect, u_orbCenter.y);
  vec2 dVec = p - center;
  vec2 pPar = p - u_pointer * u_hover * 0.075;
  float dist = length(dVec);
  vec2 dirOut = dist > 0.0005 ? (dVec / dist) : vec2(1.0, 0.0);
  vec2 dirPerp = vec2(-dirOut.y, dirOut.x);

  // Gravitational Spacetime Lens Distortion (visibly bends 3D nebula, aurora veils & stars on kicks)
  vec2 lensOffset = vec2(0.0);
  float lensRim = 0.0;
  for (int i = 0; i < 4; i++) {
    float age = u_shocks[i].x;
    float str = u_shocks[i].y;
    if (age > 0.0 && age < 1.0) {
      float prog = 1.0 - pow(1.0 - age, 2.05);
      float waveR = 0.22 + prog * 2.45;
      float bandW = 0.095 + prog * 0.14;
      float ringDist = dist - waveR;
      float env = smoothstep(0.0, 0.055, age) * pow(1.0 - age, 1.75) * str;
      float waveGrad = exp(-pow(ringDist / bandW, 2.0)) * (-ringDist / bandW);
      lensOffset += dirOut * waveGrad * env * (0.095 + u_raveEnergy * 0.065);
      lensRim += exp(-pow(ringDist / (bandW * 0.38), 2.0)) * env;
    }
  }

  // Enrich monochrome/silver covers with deep cosmic indigo-sapphire nebula depth
  float colMax = max(u_col1.r, max(u_col1.g, u_col1.b));
  float colMin = min(u_col1.r, min(u_col1.g, u_col1.b));
  float colorPresence = smoothstep(0.06, 0.28, colMax - colMin);
  vec3 neb1 = mix(vec3(0.22, 0.42, 0.90), u_col1, colorPresence);
  vec3 neb2 = mix(vec3(0.50, 0.22, 0.84), u_col2, colorPresence);
  vec3 neb3 = mix(vec3(0.30, 0.76, 0.98), u_col3, colorPresence);

  float bgLuma = dot(neb1, vec3(0.299, 0.587, 0.114));
  float bgDamp = mix(1.0, 0.56, smoothstep(0.48, 0.88, bgLuma));

  // Deep cosmic slate void (#060913)
  vec3 col = vec3(0.024, 0.033, 0.058);

  // Flowing 3D domain-warped cosmic nebula + sculpted volumetric aurora ribbons
  float dropClamped = clamp(u_drop + u_switchFlash * 0.50, 0.0, 1.3);
  float radialBreath = 1.0 - (u_subBass * 0.055 + u_raveEnergy * 0.065 + u_kick * 0.035);
  vec2 pNeb = (pPar - center) * radialBreath + center + lensOffset * 1.55;

  vec2 driftFar = vec2(u_bgPhase * (0.055 + u_raveEnergy * 0.085), sin(u_bgPhase * 0.14) * 0.14);
  vec2 driftNear = vec2(-u_bgPhase * (0.075 + u_raveEnergy * 0.11), cos(u_bgPhase * 0.12) * 0.16);

  float nFar = fbm2(pNeb * 0.85 + driftFar);
  float nNear = fbm2(pNeb * 1.52 + vec2(nFar * (1.15 + u_raveEnergy * 0.55)) + driftNear);

  float ridgeFar = smoothstep(0.32, 0.68, nFar);
  float ridgeNear = smoothstep(0.34, 0.70, nNear);

  float aurora1 = pow(max(0.0, 1.0 - abs(sin(pNeb.y * 1.85 + nFar * 3.6 - u_bgPhase * (0.24 + u_raveEnergy * 0.26) + pNeb.x * 0.55))), 3.4);
  float aurora2 = pow(max(0.0, 1.0 - abs(cos(pNeb.x * 1.45 - nNear * 3.1 + u_bgPhase * (0.20 + u_raveEnergy * 0.22) - pNeb.y * 0.75))), 3.8);

  // Chromatic gravitational wave shear (samples shifted ribbons across the shockwave)
  float lensMag = length(lensOffset);
  float auroraChroma = pow(max(0.0, 1.0 - abs(sin((pNeb.y + lensOffset.y * 1.6) * 1.85 + nFar * 3.6 - u_bgPhase * (0.24 + u_raveEnergy * 0.26) + (pNeb.x + lensOffset.x * 1.6) * 0.55))), 3.4);

  vec3 cloudCol = mix(neb2 * 0.85, neb1, ridgeNear);
  cloudCol = mix(cloudCol, neb3, 0.34 * ridgeFar);
  cloudCol *= bgDamp;

  float outerReach = exp(-dist * mix(0.88, 0.36, clamp(dropClamped * 0.55 + u_raveEnergy * 0.50, 0.0, 1.0)));
  float cloudEnergy = 0.22 + ridgeFar * 0.24 + u_mid * 0.14 + u_subBass * 0.24 + dropClamped * 0.26 + u_raveEnergy * 0.24;
  col += cloudCol * (0.35 + 0.65 * ridgeNear) * cloudEnergy * outerReach;

  // Volumetric aurora curtains flowing across 3D space (clearly visible & warped by kicks)
  float ribbonAmp = (0.14 + u_vocal * 0.16 + u_mid * 0.14 + u_subBass * 0.18 + u_raveEnergy * 0.34 + dropClamped * 0.22) * outerReach;
  col += mix(neb1, neb3, 0.55) * bgDamp * aurora1 * ribbonAmp;
  col += mix(neb2, neb3, 0.45) * bgDamp * aurora2 * ribbonAmp * 0.78;

  // Prismatic refraction highlight along gravitational spacetime shockwave
  vec3 prismTint = vec3(
    mix(neb1.r, 1.0, 0.35) * abs(auroraChroma - aurora1),
    neb3.g * lensMag * 1.8,
    mix(neb3.b, 1.0, 0.45) * abs(auroraChroma - aurora1) * 1.35
  );
  col += prismTint * (0.75 + u_raveEnergy * 0.95);
  col += mix(neb1, neb3, 0.65) * bgDamp * lensRim * (0.12 + u_raveEnergy * 0.16 + u_kick * 0.08) * (0.65 + 0.45 * ridgeNear);

  // Warm atmospheric core aura anchoring the orb naturally in cosmos
  float coreHalo = exp(-dist * (1.35 - u_subBass * 0.28 - u_raveEnergy * 0.22)) * (0.20 + u_subBass * 0.26 + u_vocal * 0.12 + dropClamped * 0.18);
  col += mix(neb2, neb1, 0.62) * bgDamp * coreHalo;

  // 3-Layer Crisp Pseudo-3D Z-Depth Starfield + Dynamic Drop Hyper-Warp Streaks
  float travel = u_bgPhase * (0.048 + u_raveEnergy * 0.34 + dropClamped * 0.10);
  vec2 starOrigin = dVec - u_pointer * u_hover * 0.055;
  for (int layer = 0; layer < 3; layer++) {
    float fl = float(layer);
    float z = fract(fl * 0.3333 + travel);
    float scale = mix(17.5, 4.8, z);
    float depthFade = smoothstep(0.0, 0.22, z) * smoothstep(1.0, 0.76, z);
    vec2 sUV = (starOrigin + lensOffset * (1.95 - z * 0.8)) * scale + vec2(fl * 9.7, fl * 13.3);
    vec2 sc = floor(sUV);
    vec2 sl = fract(sUV) - 0.5;
    float rnd = hash21(sc + fl * 37.1);
    if (rnd > 0.962) {
      vec2 jitter = vec2(fract(rnd * 73.1) - 0.5, fract(rnd * 137.9) - 0.5) * 0.46;
      vec2 delta = sl - jitter;
      float radProj = dot(delta, dirOut);
      float perpProj = dot(delta, dirPerp);
      float stretch = 1.0 + (u_raveEnergy * (2.4 + z * 3.8) + u_kick * 1.1) * smoothstep(0.18, 0.72, dist);
      float dStar = length(vec2(radProj / stretch, perpProj));
      float starCore = exp(-dStar * dStar * 380.0);
      float starHalo = exp(-dStar * dStar * 46.0) * 0.26;
      float twinkle = 0.62 + 0.38 * sin(u_bgPhase * 2.4 + rnd * 120.0);
      vec3 starTint = mix(vec3(0.90, 0.94, 1.0), neb3, 0.32 + 0.25 * fract(rnd * 19.3));
      col += starTint * (starCore + starHalo) * depthFade * twinkle * (0.48 + u_treble * 0.38 + u_raveEnergy * 0.42);
    }
  }

  float vigStrength = mix(0.40, 0.16, clamp(dropClamped * 0.6 + u_raveEnergy * 0.4, 0.0, 1.0));
  col *= 1.0 - smoothstep(0.88, 2.45, dist) * vigStrength;
  col = col / (1.0 + col * 0.38);

  float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  fragColor = vec4(max(col + dither, 0.0), 1.0);
}`;

const ORB_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform vec2  u_resolution;
uniform float u_coreSpin;
uniform float u_flowPhase;
uniform float u_breathPhase;
uniform float u_subBass;
uniform float u_bass;
uniform float u_mid;
uniform float u_vocal;
uniform float u_treble;
uniform float u_kick;
uniform float u_snare;
uniform float u_drop;
uniform float u_playBlend;
uniform float u_shockBaseR;
uniform float u_switchFlash;
uniform float u_isZen;
uniform float u_intensity;
uniform float u_raveEnergy;
uniform float u_calmBlend;
uniform vec2  u_pointer;
uniform float u_hover;
uniform vec3  u_shapeWeights;
uniform float u_bands[16];
uniform vec2  u_shocks[4];
uniform vec3  u_col1;
uniform vec3  u_col2;
uniform vec3  u_col3;

vec4 permute(vec4 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g  = step(x0.yzx, x0.xyz);
  vec3 l  = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod(i, 289.0);
  vec4 p = permute(permute(permute(
      i.z + vec4(0.0, i1.z, i2.z, 1.0))
    + i.y + vec4(0.0, i1.y, i2.y, 1.0))
    + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 1.0 / 7.0;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float fbmSmooth(vec3 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 3; i++) {
    v += a * snoise(p);
    p = p * 1.92 + vec3(1.7, 2.3, 0.9);
    a *= 0.48;
  }
  return v;
}

mat2 rot2D(float a) {
  float s = sin(a), c = cos(a);
  return mat2(c, -s, s, c);
}

float sampleBand(float t) {
  float idx = clamp(t, 0.0, 1.0) * 15.0;
  int i0 = int(floor(idx));
  int i1 = min(i0 + 1, 15);
  float f = fract(idx);
  return mix(u_bands[i0], u_bands[i1], f * f * (3.0 - 2.0 * f));
}

float evalOrbRadius(vec2 p) {
  float ang = atan(p.y, p.x);

  // Smooth calm ambient tracks (no lumpy/potato contour wobble), responsive fluid waves when active
  float deformScale = mix(1.0, 0.18, u_calmBlend);
  float idleBreath = sin(u_breathPhase) * (0.015 * mix(1.0, 1.25, u_calmBlend));
  float idleWave = (
    sin(ang * 2.0 - u_flowPhase * 0.65) * 0.008 +
    cos(ang * 3.0 - u_flowPhase * 0.48) * 0.004
  ) * deformScale;

  // High-headroom elastic bass & kick expansion (visible punch on drops without clipping)
  float subExpand  = u_subBass * (0.135 + u_raveEnergy * 0.065);
  float kickPunch  = u_kick * (0.068 + u_raveEnergy * 0.055);
  float dropExpand = clamp(u_drop, 0.0, 1.5) * 0.042 + u_switchFlash * 0.026;
  float baseR = 0.34 + idleBreath + 0.195 * tanh((subExpand + kickPunch + dropExpand) / 0.195);

  float shapeFav =
    sin(ang * 2.0 - u_coreSpin * 1.1) * (0.007 + u_bass * 0.022) +
    cos(ang * 3.0 + u_flowPhase * 0.65) * (0.004 + u_mid * 0.016);

  float prismAngle = ang * 5.0 - u_coreSpin * 1.5;
  float shapeDisc =
    cos(prismAngle) * (0.030 + u_mid * 0.042 + u_subBass * 0.024 + u_kick * 0.016) +
    cos(prismAngle * 2.0) * (0.006 + u_treble * 0.015);

  float crownAngle = ang * 8.0 - u_coreSpin * 1.65;
  float crownWave = pow(0.5 + 0.5 * cos(crownAngle), 1.85) - 0.36;
  float shapePop =
    crownWave * (0.032 + u_bass * 0.048 + u_subBass * 0.036 + u_mid * 0.022 + u_kick * 0.020) +
    sin(ang * 4.0 - u_coreSpin * 1.2) * (0.008 + u_mid * 0.022);

  float characterMorph = (
    u_shapeWeights.x * shapeFav +
    u_shapeWeights.y * shapeDisc +
    u_shapeWeights.z * shapePop
  ) * mix(1.0, 0.36, u_calmBlend);

  float symA = abs(fract((ang - u_coreSpin * 0.42) / 6.2831853 + 0.5) * 2.0 - 1.0);
  float specLow  = sampleBand(symA * 0.36);
  float specMid  = sampleBand(0.20 + symA * 0.52);
  float specHigh = sampleBand(0.54 + symA * 0.46);

  float angNoise = snoise(vec3(cos(ang) * 1.45, sin(ang) * 1.45, u_flowPhase * 0.28));

  float fluidLow = specLow * (
    0.044 * cos(ang * 2.0 - u_coreSpin * 1.05 + u_flowPhase * 0.35) +
    0.024 * sin(ang * 3.0 + u_flowPhase * 0.55) +
    0.020 * angNoise
  );
  float fluidMid = specMid * (
    0.046 * sin(ang * 3.0 - u_flowPhase * 1.15 + specLow * 1.35) +
    0.024 * cos(ang * 4.0 + u_flowPhase * 0.85) +
    0.014 * angNoise
  );
  float fluidHigh = specHigh * (
    0.024 * cos(ang * 6.0 - u_flowPhase * 1.75) +
    0.013 * sin(ang * 7.0 + u_flowPhase * 1.35)
  );

  float audioDeform = u_playBlend * (fluidLow + fluidMid + fluidHigh) * deformScale;
  float subOrganicLobe = sin(ang * 2.0 - u_coreSpin * 1.35 + u_flowPhase * 0.45) * 0.030 * u_subBass * deformScale;
  float angularDelta = (idleWave + characterMorph + audioDeform + subOrganicLobe) * mix(1.0, 1.24, u_raveEnergy);
  float smoothDelta = 0.165 * tanh(angularDelta / 0.165);

  return max(0.24, baseR + smoothDelta);
}

vec3 shadeSphere(vec2 p, float R, out float sphereAlpha) {
  float r = length(p);
  float edgeSoftness = 0.016 + u_subBass * 0.011 + u_kick * 0.005;
  sphereAlpha = 1.0 - smoothstep(R - edgeSoftness, R + edgeSoftness, r);

  vec2 np = p / max(R, 0.001);
  float zSq = max(0.0, 1.0 - dot(np, np));
  float z = sqrt(zSq);
  vec3 N = normalize(vec3(np, z + 0.0001));

  // Interactive cursor 3D tilt parallax
  vec2 tilt = u_pointer * u_hover * 0.28;
  vec3 sp = N;
  sp.xz = rot2D(u_coreSpin + tilt.x) * sp.xz;
  sp.yz = rot2D(0.28 + u_coreSpin * 0.35 - tilt.y) * sp.yz;

  vec3 drift = vec3(u_flowPhase * 0.14, -u_flowPhase * 0.08, u_flowPhase * 0.11);
  float warpAmp = 0.38 + u_playBlend * (u_mid * 0.54 + u_subBass * 0.34 + u_bass * 0.22);
  float n1 = fbmSmooth(sp * (1.55 + u_shapeWeights.y * 0.35) + drift);
  float n2 = fbmSmooth(sp * 2.25 + vec3(n1 * warpAmp) - drift * 0.65);

  float silkBand1 = smoothstep(-0.65, 0.85, sin(n2 * 2.5 + sp.y * 1.8 - u_flowPhase * 0.42));
  float silkBand2 = smoothstep(-0.45, 0.95, cos(n1 * 2.3 - sp.x * 1.7 + u_flowPhase * 0.30));

  float ang = atan(p.y, p.x);
  float normR = clamp(r / max(R, 0.001), 0.0, 1.0);

  // Counter-rotating deep Inner Nucleus (3D glass refraction depth + Vocal heart)
  vec2 innerOffset = np - u_pointer * u_hover * 0.14;
  float innerDist = length(innerOffset);
  vec3 spInner = N;
  spInner.xz = rot2D(-u_coreSpin * 0.72 + tilt.x * 1.4) * spInner.xz;
  spInner.xy = rot2D(u_flowPhase * 0.22) * spInner.xy;
  float innerNoise = snoise(spInner * 2.4 - drift * 0.8);
  float nucleusMask = exp(-innerDist * innerDist * (4.8 - u_vocal * 1.5 - u_subBass * 0.9));
  float nucleusFilaments = pow(smoothstep(-0.1, 0.75, sin(innerNoise * 4.5 + u_flowPhase * 0.8)), 1.7);

  // Character-specific internal liquid-glass optical ridges
  float prismCaustic = u_shapeWeights.y
    * pow(0.5 + 0.5 * cos(ang * 5.0 - u_coreSpin * 1.5 + n1 * 1.5), 3.0)
    * (0.24 + u_treble * 0.55 + u_mid * 0.25);

  float ferroCrest = pow(0.5 + 0.5 * cos(ang * 8.0 - u_coreSpin * 1.65 + n1 * 1.25), 3.4);
  float ferroRidgeMask = smoothstep(0.24, 0.96, normR) * (0.55 + 0.45 * silkBand1);
  float popularRidge = u_shapeWeights.z * ferroCrest * ferroRidgeMask * (0.22 + u_bass * 0.36 + u_mid * 0.34 + u_subBass * 0.22);

  float colLuma = dot(u_col1, vec3(0.299, 0.587, 0.114));
  float brightDamp = mix(1.0, 0.26, smoothstep(0.50, 0.88, colLuma));

  vec3 darkCore = mix(vec3(0.044, 0.055, 0.098), vec3(0.11, 0.14, 0.22), smoothstep(0.65, 0.95, colLuma));
  vec3 body = mix(darkCore, u_col2 * 0.90, 0.34 + silkBand1 * 0.42);
  vec3 swirledPrimary = mix(u_col2, u_col1, 0.72) * mix(1.08, 0.82, smoothstep(0.58, 0.92, colLuma));
  body = mix(body, swirledPrimary, silkBand2 * (0.34 + u_mid * 0.40 + u_subBass * 0.18 + u_raveEnergy * 0.12));

  // Inner nucleus vocal-driven bioluminescence & track-switch ignition bloom
  vec3 nucleusColor = mix(u_col3, u_col1, 0.35);
  body += nucleusColor * nucleusMask * (0.14 + u_vocal * 0.52 + nucleusFilaments * (0.20 + u_vocal * 0.36) + u_switchFlash * 0.50 + u_raveEnergy * 0.20) * brightDamp;

  float sheen = pow(clamp(silkBand1 * silkBand2, 0.0, 1.0), 1.55);
  body += u_col3 * (sheen * (0.26 + u_treble * 0.82 + u_mid * 0.34 + u_raveEnergy * 0.22) + prismCaustic) * brightDamp;
  body += mix(u_col1, u_col3, 0.45 + 0.35 * silkBand2) * popularRidge * brightDamp;

  float fresnel = pow(1.0 - clamp(z, 0.0, 1.0), 2.15);
  vec3 rimColor = mix(u_col1, u_col3, 0.48 + 0.48 * sin(ang - u_coreSpin * 1.15));
  vec3 darkKickRim = mix(u_col1, u_col2, 0.28);
  body += rimColor * fresnel * (0.72 + u_subBass * 0.68 + u_mid * 0.36 + u_treble * 0.44 + u_drop * 0.26 + u_snare * 0.32 + u_raveEnergy * 0.30) * mix(1.0, 0.52, smoothstep(0.56, 0.90, colLuma));
  body += darkKickRim * pow(fresnel, 1.50) * u_kick * (0.64 + u_raveEnergy * 0.28) * brightDamp;

  vec3 lightDir = normalize(vec3(-0.45 + tilt.x * 0.9, 0.58 + tilt.y * 0.9, 0.68));
  vec3 perturbedN = normalize(N + vec3(n1, n2, 0.0) * (0.15 + u_playBlend * (u_mid * 0.22 + u_treble * 0.14 + u_subBass * 0.10)));
  float spec = pow(max(dot(perturbedN, lightDir), 0.0), 13.0);
  body += mix(vec3(0.95, 0.97, 1.0), u_col3, 0.42) * spec * (0.20 + u_treble * 0.50 + u_mid * 0.22 + u_hover * 0.12) * brightDamp;

  float heart = exp(-normR * normR * (4.4 - u_subBass * 1.50 - u_raveEnergy * 0.55));
  vec3 heartCol = mix(u_col1, u_col3, 0.24 + u_subBass * 0.20);
  body += heartCol * heart * (0.09 + u_subBass * 0.44 + u_drop * 0.22 + u_kick * 0.22 + u_raveEnergy * 0.16) * brightDamp;

  // Preserve 3D liquid-glass depth shading on bright white/pastel album covers
  body *= mix(0.84, 1.08, pow(max(z, 0.05), 0.42));

  return body;
}

float evalOrbitalArc(vec2 uv, float rotA, float tiltY, float rad, float phaseShift, float snareBoost) {
  vec2 rp = rot2D(rotA) * uv;
  rp.y /= tiltY;
  float er = length(rp);
  float eAng = atan(rp.y, rp.x);
  float ribbon = exp(-pow((er - rad) / 0.0085, 2.0));
  float crescent = pow(max(0.0, 0.5 + 0.5 * cos(eAng - phaseShift)), 4.5);
  return ribbon * crescent * (0.36 + u_mid * 0.52 + snareBoost * 0.58 + u_hover * 0.18);
}

void main() {
  vec2 uv = v_uv;
  uv.x *= u_resolution.x / max(u_resolution.y, 1.0);
  float r = length(uv);
  float ang = atan(uv.y, uv.x);

  float chromaAmt = 0.0028 + u_subBass * 0.0145 + u_kick * 0.0095 + u_treble * 0.0055 + u_snare * 0.007;
  vec2 radialDir = r > 0.0001 ? (uv / r) : vec2(0.0);

  float R0 = evalOrbRadius(uv);
  vec3 orbColor = vec3(0.0);
  float orbAlpha = 0.0;
  if (r < R0 + 0.045) {
    float alphaG = 0.0;
    vec3 colCenter = shadeSphere(uv, R0, alphaG);
    float rimZone = smoothstep(R0 * 0.52, R0 * 1.04, r);
    float edgeSoft = 0.016 + u_subBass * 0.011 + u_kick * 0.005;
    float dispR = chromaAmt * rimZone;
    float alphaR = 1.0 - smoothstep(R0 - edgeSoft, R0 + edgeSoft, r - dispR);
    float alphaB = 1.0 - smoothstep(R0 - edgeSoft, R0 + edgeSoft, r + dispR);
    orbColor = vec3(
      colCenter.r * (1.0 + 0.22 * rimZone * (alphaR - alphaG + 0.35)),
      colCenter.g,
      colCenter.b * (1.0 + 0.24 * rimZone * (alphaB - alphaG + 0.35))
    );
    orbAlpha = max(alphaG, max(alphaR, alphaB) * 0.82);
  }

  // 1) Organic plasma wisps around orb perimeter (smoothly kept inside orb canvas radius)
  float auraEnergy = clamp(u_subBass * 0.56 + u_drop * 0.48 + u_mid * 0.34 + u_treble * 0.22 + u_kick * 0.24 + u_snare * 0.22 + u_raveEnergy * 0.28, 0.0, 1.45);
  vec2 auraRot = rot2D(-u_coreSpin * 0.65) * uv;
  float wisp1 = snoise(vec3(auraRot * 2.1, u_flowPhase * 0.16));
  float wisp2 = snoise(vec3(auraRot * 3.4 + vec2(4.2, -2.7), u_flowPhase * 0.22));
  float organicWarp = (wisp1 * 0.08 + wisp2 * 0.038) * mix(1.0, 0.35, u_calmBlend);

  float distOut = max(0.0, (r + organicWarp) - R0 * 0.87);
  float softBound = pow(clamp(1.0 - smoothstep(R0 * 0.80, 0.93, r + organicWarp * 0.45), 0.0, 1.0), 1.8);

  float glowTight = exp(-distOut * (6.6 - min(auraEnergy, 1.2) * 1.9)) * softBound;
  float glowCloud = exp(-distOut * (4.2 - min(auraEnergy, 1.2) * 1.0)) * softBound * (0.65 + 0.35 * wisp1);

  float auraAngleMix = 0.5 + 0.5 * sin(ang - u_coreSpin * 1.05 + wisp2 * 0.8);
  vec3 auraTint = mix(u_col2, u_col1, auraAngleMix);

  vec3 aura =
    auraTint * glowTight * (0.075 + auraEnergy * 0.48 + u_kick * 0.18) +
    mix(u_col2, u_col3, 0.35 + 0.25 * wisp2) * glowCloud * (0.018 + pow(auraEnergy, 1.3) * 0.26);

  // 2) Flowing 3D Orbital Plasma Filaments
  float arc1 = evalOrbitalArc(uv, 0.45 + u_pointer.x * u_hover * 0.15, 0.44, R0 * 1.22 + u_subBass * 0.04, u_flowPhase * 1.25, u_snare);
  float arc2 = evalOrbitalArc(uv, -0.78 - u_pointer.y * u_hover * 0.15, 0.38, R0 * 1.32 + u_mid * 0.05, -u_flowPhase * 0.95 + 2.1, u_snare);
  float arc3 = evalOrbitalArc(uv, 1.48 + u_coreSpin * 0.2, 0.52, R0 * 1.14 + u_vocal * 0.04, u_flowPhase * 1.55 + 4.2, u_kick);
  float filamentMult = mix(1.0, 1.38, u_raveEnergy);
  aura += mix(u_col3, u_col1, 0.45) * arc1 * 0.56 * filamentMult;
  aura += mix(u_col1, u_col2, 0.35) * arc2 * 0.44 * filamentMult;
  aura += u_col3 * arc3 * 0.36 * filamentMult;

  // 3) Widget-only Anamorphic Spark (disabled in Zen Mode so full-screen BG handles infinite flares with zero box seam)
  float dropC = clamp(u_drop + u_switchFlash * 0.5, 0.0, 1.35);
  vec2 sparkAnam = uv * vec2(0.45 - min(dropC, 1.0) * 0.12 - u_snare * 0.06, 3.6 - u_subBass * 0.55);
  float sparkStreak = exp(-dot(sparkAnam, sparkAnam) * (3.8 - min(dropC, 1.0) * 1.1));
  vec2 sparkCrossUV = uv * vec2(3.1, 0.85);
  float sparkCross = exp(-dot(sparkCrossUV, sparkCrossUV) * 4.5) * 0.45;
  vec3 sparkHue = mix(u_col1, u_col3, 0.42);
  aura += sparkHue * (sparkStreak + sparkCross) * (0.075 + u_subBass * 0.28 + dropC * 0.36 + u_treble * 0.12 + u_snare * 0.34) * (1.0 - u_isZen);

  // 4) Acoustic Kick & Tap Shockwaves
  for (int i = 0; i < 4; i++) {
    float age = u_shocks[i].x;
    float str = u_shocks[i].y;
    if (age > 0.0 && age < 1.0) {
      float prog = 1.0 - pow(1.0 - age, 2.15);
      float ringR = u_shockBaseR + prog * 0.42;
      float widthCore = 0.011 + prog * 0.024;
      float widthHalo = 0.032 + prog * 0.048;
      float env = smoothstep(0.0, 0.065, age) * pow(1.0 - age, 2.2);

      float disp = 0.0036 * str * (1.0 - age * 0.45);
      float wR = exp(-pow((r - (ringR + disp)) / widthCore, 2.0));
      float wG = exp(-pow((r - ringR) / widthCore, 2.0));
      float wB = exp(-pow((r - (ringR - disp)) / widthCore, 2.0));
      float softHalo = exp(-pow((r - ringR) / widthHalo, 2.0)) * 0.28;

      float shimmer = 0.82 + 0.18 * sin(ang * 3.0 - u_coreSpin * 1.8 + prog * 4.2);
      vec3 ringTint = mix(u_col2, u_col1, 0.58 - prog * 0.18);
      ringTint = mix(ringTint, u_col3, 0.22 + prog * 0.20);
      vec3 shockRGB = (vec3(wR, wG, wB) * 0.62 + vec3(softHalo)) * mix(ringTint, vec3(1.0), 0.06);
      aura += shockRGB * env * str * shimmer * 0.15;
    }
  }

  float canvasMask = 1.0 - smoothstep(0.74, 0.96, r);
  vec3 finalRGB = orbColor * orbAlpha + aura * (1.0 - orbAlpha * 0.66) * canvasMask;
  finalRGB = finalRGB / (1.0 + finalRGB * 0.22);

  float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  finalRGB = max(finalRGB + dither, 0.0);

  float lumAlpha = clamp(max(finalRGB.r, max(finalRGB.g, finalRGB.b)), 0.0, 1.0);
  float finalAlpha = clamp(max(orbAlpha, lumAlpha) * canvasMask, 0.0, 1.0);

  fragColor = vec4(finalRGB * canvasMask, finalAlpha);
}`;

const PARTICLE_VERTEX_SHADER = `#version 300 es
in vec4 a_seed;
uniform vec2  u_resolution;
uniform float u_orbitPhase;
uniform float u_flowPhase;
uniform float u_sparklePhase;
uniform float u_subBass;
uniform float u_mid;
uniform float u_treble;
uniform float u_kick;
uniform float u_snare;
uniform float u_drop;
uniform float u_raveEnergy;
uniform float u_calmBlend;
uniform float u_shockBaseR;
uniform vec2  u_pointer;
uniform float u_hover;
uniform vec3  u_shapeWeights;
uniform vec2  u_shocks[4];
uniform float u_dpr;

out float v_alpha;
out float v_tint;
out float v_sparkle;

void main() {
  float speedWeight = (0.55 + a_seed.z * 0.75) * (mix(1.0, 0.55, u_calmBlend) + u_raveEnergy * 0.65);
  float angle = a_seed.x + u_orbitPhase * speedWeight;

  float fieldSpread =
    u_shapeWeights.x * 1.00 +
    u_shapeWeights.y * 1.12 +
    u_shapeWeights.z * 0.97;

  float midWave = sin(angle * 3.0 - u_flowPhase * 1.35 + a_seed.w * 6.2831) * (0.012 + u_mid * 0.054) * mix(1.0, 0.45, u_calmBlend);
  float midBreath = cos(u_flowPhase * 1.2 + a_seed.w * 15.7) * (0.008 + u_mid * 0.024);
  float gravitySwell = u_subBass * (0.095 + u_raveEnergy * 0.05) + u_drop * 0.055;
  float kickPush = u_kick * (0.042 + 0.032 * fract(a_seed.w * 7.3) + u_raveEnergy * 0.042);

  float rad = a_seed.y * fieldSpread + gravitySwell + midWave + midBreath + kickPush;

  float shockExcite = 0.0;
  for (int i = 0; i < 4; i++) {
    float age = u_shocks[i].x;
    float str = u_shocks[i].y;
    if (age > 0.0 && age < 1.0) {
      float prog = 1.0 - pow(1.0 - age, 2.15);
      float ringR = u_shockBaseR + prog * 0.42;
      float hit = exp(-pow((rad - ringR) / 0.055, 2.0)) * smoothstep(0.0, 0.06, age) * pow(1.0 - age, 1.8);
      shockExcite += hit * str;
    }
  }
  rad += shockExcite * 0.045;

  float tilt = 0.54 + 0.38 * sin(a_seed.w * 6.2831);
  float x3d = cos(angle) * rad;
  float y3d = sin(angle) * rad * tilt;
  float z3d = sin(angle) * 0.5;

  float planeAngle = a_seed.w * 3.14159;
  float cs = cos(planeAngle), sn = sin(planeAngle);
  vec2 pos = vec2(x3d * cs - y3d * sn, x3d * sn + y3d * cs);

  // Subtle magnetic pull toward interactive cursor/touch point
  vec2 toPtr = u_pointer - pos;
  float ptrDist = length(toPtr);
  float ptrPull = exp(-ptrDist * ptrDist * 3.2) * u_hover;
  pos += toPtr * ptrPull * 0.14;

  pos.x /= (u_resolution.x / max(u_resolution.y, 1.0));
  gl_Position = vec4(pos, 0.0, 1.0);

  float twinkleRaw = 0.5 + 0.5 * sin(u_sparklePhase * (2.4 + a_seed.z * 2.6) + a_seed.w * 31.4);
  float trebleSparkle = pow(twinkleRaw, 2.2) * u_treble;
  float midGlow = (0.5 + 0.5 * sin(u_flowPhase * 1.9 + a_seed.w * 18.0)) * u_mid;

  float depthScale = 0.62 + 0.58 * (z3d + 0.5);
  float energy = clamp(
    midGlow * 0.62 +
    trebleSparkle * 1.15 +
    u_subBass * 0.36 +
    u_drop * 0.38 +
    u_snare * 0.55 +
    shockExcite * 0.65 +
    ptrPull * 0.45,
    0.0, 1.5
  );

  gl_PointSize = (1.9 + a_seed.w * 2.2 + trebleSparkle * 3.1 + midGlow * 1.4 + shockExcite * 1.8 + ptrPull * 1.6) * depthScale * u_dpr;

  float edgeFade = 1.0 - smoothstep(0.70, 0.94, length(pos));
  v_alpha = (0.16 + 0.30 * twinkleRaw + energy * 0.46) * depthScale * edgeFade;
  v_tint = clamp(fract(a_seed.w * 3.7) * 0.7 + trebleSparkle * 0.45, 0.0, 1.0);
  v_sparkle = clamp(trebleSparkle * 0.85 + shockExcite * 0.35 + midGlow * 0.25 + ptrPull * 0.3, 0.0, 1.0);
}`;

const PARTICLE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in float v_alpha;
in float v_tint;
in float v_sparkle;
uniform vec3 u_col1;
uniform vec3 u_col2;
uniform vec3 u_col3;
out vec4 fragColor;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c) * 2.0;
  if (d > 1.0) discard;
  float core = pow(1.0 - d, 2.8);
  float halo = pow(1.0 - d, 1.45) * 0.44;
  float glow = core + halo;
  vec3 baseCol = mix(u_col2, u_col1, v_tint);
  vec3 col = mix(baseCol, u_col3, clamp(v_tint * 0.65 + v_sparkle * 0.55, 0.0, 1.0));
  col = mix(col, vec3(1.0), clamp(0.18 * core + v_sparkle * 0.42, 0.0, 0.72));
  float a = glow * v_alpha;
  fragColor = vec4(col * a, a);
}`;

const softClip = (x: number, ceiling = 1.0): number =>
  ceiling * Math.tanh(Math.max(0, x) / ceiling);

function shapeDynamic(val: number, floor: number, gamma: number, ceiling = 1.0): number {
  const above = Math.max(0, (val - floor) / (1 - floor));
  return softClip(Math.pow(above, gamma) * 1.18, ceiling);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function resolveTargetPalette(
  waveSettings?: { mood?: string; activity?: string } | null,
  dynamicAccentEnabled = true,
  orbColors: OrbColorSet = getCurrentOrbColors(),
  hasTrackCover = false
): AuraPalette {
  const key =
    (waveSettings?.activity && PALETTES[waveSettings.activity] ? waveSettings.activity : null) ??
    (waveSettings?.mood && PALETTES[waveSettings.mood] ? waveSettings.mood : null) ??
    null;

  const moodPalette = key ? PALETTES[key] : PALETTES.active;
  if (!dynamicAccentEnabled) return moodPalette;

  if (key && hasTrackCover) {
    return blendPalettes(orbColors, moodPalette, 0.18);
  }
  if (hasTrackCover) return orbColors;
  return key ? moodPalette : orbColors;
}

function resolveTargetShape(waveSettings?: { character?: string } | null): ShapeWeights {
  const charKey = waveSettings?.character;
  return charKey && CHARACTER_SHAPES[charKey] ? CHARACTER_SHAPES[charKey] : CHARACTER_SHAPES.favorite;
}

function compileProgram(
  gl: WebGL2RenderingContext,
  vsSource: string,
  fsSource: string
): WebGLProgram | null {
  const compileShader = (type: number, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('[WaveVisualizerOrb] Shader compile error:', gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  };
  const vs = compileShader(gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl.FRAGMENT_SHADER, fsSource);
  if (!vs || !fs) return null;
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error('[WaveVisualizerOrb] Program link error:', gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

export const WaveVisualizerOrb: React.FC<WaveVisualizerOrbProps> = ({
  onTogglePlay,
  isPlaying: propIsPlaying,
  hideCenterButton = false,
  showAmbientBackground = false,
  className,
  paused = false,
  lowPowerMode = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const waveSettings = usePlayerStore((s) => s.waveSettings);
  const currentTrackId = usePlayerStore((s) => s.currentTrack?.id);
  const hasTrackCover = usePlayerStore((s) => Boolean(s.currentTrack?.cover_uri));
  const storeIsPlaying = usePlayerStore((s) => s.isPlaying);
  const nowPlayingOpen = useWindowStore((s) => s.nowPlayingOpen);
  const zenStageOpen = useWindowStore((s) => s.zenStageOpen);
  const dynamicAccentEnabled = useWindowStore((s) => s.dynamicAccentEnabled);
  const effectiveIsPlaying = propIsPlaying ?? storeIsPlaying;

  const isPlayingRef = useRef<boolean>(effectiveIsPlaying);
  const nowPlayingOpenRef = useRef<boolean>(nowPlayingOpen);
  const zenStageOpenRef = useRef<boolean>(zenStageOpen);
  const dynamicAccentRef = useRef<boolean>(dynamicAccentEnabled);
  const hasTrackCoverRef = useRef<boolean>(hasTrackCover);
  const waveSettingsRef = useRef(waveSettings);
  const pausedRef = useRef<boolean>(paused);
  const lowPowerRef = useRef<boolean>(lowPowerMode);
  const resumeLoopRef = useRef<(() => void) | null>(null);
  const targetPaletteRef = useRef<AuraPalette>(
    resolveTargetPalette(waveSettings, dynamicAccentEnabled, getCurrentOrbColors(), hasTrackCover)
  );
  const targetShapeRef = useRef<ShapeWeights>(resolveTargetShape(waveSettings));

  // Interactive pointer & track switch refs
  const pointerTargetRef = useRef<[number, number]>([0, 0]);
  const hoverTargetRef = useRef<number>(0);
  const switchFlashTriggerRef = useRef<number>(0);
  const pointerShockTriggerRef = useRef<number>(0);
  const prevTrackIdRef = useRef<string | undefined>(currentTrackId);

  useEffect(() => {
    isPlayingRef.current = effectiveIsPlaying;
  }, [effectiveIsPlaying]);

  useEffect(() => {
    pausedRef.current = paused;
    if (!paused) {
      resumeLoopRef.current?.();
    }
  }, [paused]);

  useEffect(() => {
    lowPowerRef.current = lowPowerMode;
  }, [lowPowerMode]);

  useEffect(() => {
    nowPlayingOpenRef.current = nowPlayingOpen;
    zenStageOpenRef.current = zenStageOpen;
    if (!nowPlayingOpen && (showAmbientBackground || !zenStageOpen)) {
      resumeLoopRef.current?.();
    }
  }, [nowPlayingOpen, zenStageOpen, showAmbientBackground]);

  useEffect(() => {
    waveSettingsRef.current = waveSettings;
    dynamicAccentRef.current = dynamicAccentEnabled;
    hasTrackCoverRef.current = hasTrackCover;
    targetPaletteRef.current = resolveTargetPalette(
      waveSettings,
      dynamicAccentEnabled,
      getCurrentOrbColors(),
      hasTrackCover
    );
  }, [waveSettings, waveSettings?.mood, waveSettings?.activity, dynamicAccentEnabled, hasTrackCover]);

  useEffect(() => {
    targetShapeRef.current = resolveTargetShape(waveSettings);
  }, [waveSettings?.character]);

  useEffect(() => {
    return subscribeAccentColor((palette) => {
      targetPaletteRef.current = resolveTargetPalette(
        waveSettingsRef.current,
        dynamicAccentRef.current,
        palette.orbColors,
        hasTrackCoverRef.current
      );
    });
  }, []);

  useEffect(() => {
    if (currentTrackId && prevTrackIdRef.current && currentTrackId !== prevTrackIdRef.current) {
      switchFlashTriggerRef.current = 1.0;
    }
    prevTrackIdRef.current = currentTrackId;
  }, [currentTrackId]);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    pointerTargetRef.current = [Math.max(-1, Math.min(1, nx)), Math.max(-1, Math.min(1, ny))];
    hoverTargetRef.current = 1.0;
  };

  const handlePointerLeave = () => {
    hoverTargetRef.current = 0;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    handlePointerMove(e);
    pointerShockTriggerRef.current = 0.72;
    triggerHaptic('selection');
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      premultipliedAlpha: true,
      powerPreference: 'high-performance',
    });
    if (!gl) return;

    const orbProg = compileProgram(gl, QUAD_VERTEX_SHADER, ORB_FRAGMENT_SHADER);
    const particleProg = compileProgram(gl, PARTICLE_VERTEX_SHADER, PARTICLE_FRAGMENT_SHADER);
    if (!orbProg || !particleProg) return;

    const bgCanvas = showAmbientBackground ? bgCanvasRef.current : null;
    const bgGl = bgCanvas
      ? bgCanvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' })
      : null;
    const bgProg = bgGl ? compileProgram(bgGl, QUAD_VERTEX_SHADER, BG_FRAGMENT_SHADER) : null;

    let bgVAO: WebGLVertexArrayObject | null = null;
    let bgBuf: WebGLBuffer | null = null;
    if (bgGl && bgProg) {
      bgVAO = bgGl.createVertexArray();
      bgBuf = bgGl.createBuffer();
      bgGl.bindVertexArray(bgVAO);
      bgGl.bindBuffer(bgGl.ARRAY_BUFFER, bgBuf);
      bgGl.bufferData(bgGl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), bgGl.STATIC_DRAW);
      const loc = bgGl.getAttribLocation(bgProg, 'a_pos');
      bgGl.enableVertexAttribArray(loc);
      bgGl.vertexAttribPointer(loc, 2, bgGl.FLOAT, false, 0, 0);
      bgGl.bindVertexArray(null);
    }

    const bgLoc = bgGl && bgProg ? {
      resolution:  bgGl.getUniformLocation(bgProg, 'u_resolution'),
      orbCenter:   bgGl.getUniformLocation(bgProg, 'u_orbCenter'),
      bgPhase:     bgGl.getUniformLocation(bgProg, 'u_bgPhase'),
      subBass:     bgGl.getUniformLocation(bgProg, 'u_subBass'),
      mid:         bgGl.getUniformLocation(bgProg, 'u_mid'),
      vocal:       bgGl.getUniformLocation(bgProg, 'u_vocal'),
      treble:      bgGl.getUniformLocation(bgProg, 'u_treble'),
      kick:        bgGl.getUniformLocation(bgProg, 'u_kick'),
      snare:       bgGl.getUniformLocation(bgProg, 'u_snare'),
      drop:        bgGl.getUniformLocation(bgProg, 'u_drop'),
      intensity:   bgGl.getUniformLocation(bgProg, 'u_intensity'),
      raveEnergy:  bgGl.getUniformLocation(bgProg, 'u_raveEnergy'),
      calmBlend:   bgGl.getUniformLocation(bgProg, 'u_calmBlend'),
      switchFlash: bgGl.getUniformLocation(bgProg, 'u_switchFlash'),
      pointer:     bgGl.getUniformLocation(bgProg, 'u_pointer'),
      hover:       bgGl.getUniformLocation(bgProg, 'u_hover'),
      shocks:      bgGl.getUniformLocation(bgProg, 'u_shocks[0]') || bgGl.getUniformLocation(bgProg, 'u_shocks'),
      col1:        bgGl.getUniformLocation(bgProg, 'u_col1'),
      col2:        bgGl.getUniformLocation(bgProg, 'u_col2'),
      col3:        bgGl.getUniformLocation(bgProg, 'u_col3'),
    } : null;

    const quadVAO = gl.createVertexArray();
    const quadBuf = gl.createBuffer();
    gl.bindVertexArray(quadVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(orbProg, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const particleVAO = gl.createVertexArray();
    const partBuf = gl.createBuffer();
    const seeds = new Float32Array(PARTICLE_COUNT * 4);
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      seeds[i * 4 + 0] = (i / PARTICLE_COUNT) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      seeds[i * 4 + 1] = 0.45 + Math.random() * 0.34;
      seeds[i * 4 + 2] = 0.35 + Math.random() * 0.65;
      seeds[i * 4 + 3] = Math.random();
    }
    gl.bindVertexArray(particleVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, partBuf);
    gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
    const aSeed = gl.getAttribLocation(particleProg, 'a_seed');
    gl.enableVertexAttribArray(aSeed);
    gl.vertexAttribPointer(aSeed, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    const orbLoc = {
      resolution:   gl.getUniformLocation(orbProg, 'u_resolution'),
      coreSpin:     gl.getUniformLocation(orbProg, 'u_coreSpin'),
      flowPhase:    gl.getUniformLocation(orbProg, 'u_flowPhase'),
      breathPhase:  gl.getUniformLocation(orbProg, 'u_breathPhase'),
      subBass:      gl.getUniformLocation(orbProg, 'u_subBass'),
      bass:         gl.getUniformLocation(orbProg, 'u_bass'),
      mid:          gl.getUniformLocation(orbProg, 'u_mid'),
      vocal:        gl.getUniformLocation(orbProg, 'u_vocal'),
      treble:       gl.getUniformLocation(orbProg, 'u_treble'),
      kick:         gl.getUniformLocation(orbProg, 'u_kick'),
      snare:        gl.getUniformLocation(orbProg, 'u_snare'),
      drop:         gl.getUniformLocation(orbProg, 'u_drop'),
      playBlend:    gl.getUniformLocation(orbProg, 'u_playBlend'),
      shockBaseR:   gl.getUniformLocation(orbProg, 'u_shockBaseR'),
      switchFlash:  gl.getUniformLocation(orbProg, 'u_switchFlash'),
      isZen:        gl.getUniformLocation(orbProg, 'u_isZen'),
      intensity:    gl.getUniformLocation(orbProg, 'u_intensity'),
      raveEnergy:   gl.getUniformLocation(orbProg, 'u_raveEnergy'),
      calmBlend:    gl.getUniformLocation(orbProg, 'u_calmBlend'),
      pointer:      gl.getUniformLocation(orbProg, 'u_pointer'),
      hover:        gl.getUniformLocation(orbProg, 'u_hover'),
      shapeWeights: gl.getUniformLocation(orbProg, 'u_shapeWeights'),
      bands:        gl.getUniformLocation(orbProg, 'u_bands[0]') || gl.getUniformLocation(orbProg, 'u_bands'),
      shocks:       gl.getUniformLocation(orbProg, 'u_shocks[0]') || gl.getUniformLocation(orbProg, 'u_shocks'),
      col1:         gl.getUniformLocation(orbProg, 'u_col1'),
      col2:         gl.getUniformLocation(orbProg, 'u_col2'),
      col3:         gl.getUniformLocation(orbProg, 'u_col3'),
    };

    const partLoc = {
      resolution:   gl.getUniformLocation(particleProg, 'u_resolution'),
      orbitPhase:   gl.getUniformLocation(particleProg, 'u_orbitPhase'),
      flowPhase:    gl.getUniformLocation(particleProg, 'u_flowPhase'),
      sparklePhase: gl.getUniformLocation(particleProg, 'u_sparklePhase'),
      subBass:      gl.getUniformLocation(particleProg, 'u_subBass'),
      mid:          gl.getUniformLocation(particleProg, 'u_mid'),
      treble:       gl.getUniformLocation(particleProg, 'u_treble'),
      kick:         gl.getUniformLocation(particleProg, 'u_kick'),
      snare:        gl.getUniformLocation(particleProg, 'u_snare'),
      drop:         gl.getUniformLocation(particleProg, 'u_drop'),
      raveEnergy:   gl.getUniformLocation(particleProg, 'u_raveEnergy'),
      calmBlend:    gl.getUniformLocation(particleProg, 'u_calmBlend'),
      shockBaseR:   gl.getUniformLocation(particleProg, 'u_shockBaseR'),
      pointer:      gl.getUniformLocation(particleProg, 'u_pointer'),
      hover:        gl.getUniformLocation(particleProg, 'u_hover'),
      shapeWeights: gl.getUniformLocation(particleProg, 'u_shapeWeights'),
      shocks:       gl.getUniformLocation(particleProg, 'u_shocks[0]') || gl.getUniformLocation(particleProg, 'u_shocks'),
      dpr:          gl.getUniformLocation(particleProg, 'u_dpr'),
      col1:         gl.getUniformLocation(particleProg, 'u_col1'),
      col2:         gl.getUniformLocation(particleProg, 'u_col2'),
      col3:         gl.getUniformLocation(particleProg, 'u_col3'),
    };

    const isMobileDevice =
      typeof navigator !== 'undefined' &&
      (/iPad|iPhone|iPod|Android/i.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
    let dprScale = 1.0;
    const maxDpr = lowPowerRef.current ? 0.85 : 1.5;
    let currentDpr = Math.min((window.devicePixelRatio || 1) * dprScale, maxDpr);
    let orbCenterNDC: [number, number] = [0, 0];

    const syncOrbCenter = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const cx = (rect.left + rect.width * 0.5) / Math.max(1, window.innerWidth);
      const cy = (rect.top + rect.height * 0.5) / Math.max(1, window.innerHeight);
      orbCenterNDC = [cx * 2 - 1, 1 - cy * 2];
    };

    const handleResize = () => {
      const rect = container.getBoundingClientRect();
      const targetMaxDpr = lowPowerRef.current ? 0.85 : 1.5;
      currentDpr = Math.min((window.devicePixelRatio || 1) * dprScale, targetMaxDpr);
      const w = Math.max(1, Math.round(rect.width * currentDpr));
      const h = Math.max(1, Math.round(rect.height * currentDpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
      syncOrbCenter();

      if (bgGl && bgCanvas) {
        const bgMax = isMobileDevice ? 0.5 : 0.6;
        const bw = Math.max(1, Math.round(window.innerWidth * bgMax * dprScale));
        const bh = Math.max(1, Math.round(window.innerHeight * bgMax * dprScale));
        if (bgCanvas.width !== bw || bgCanvas.height !== bh) {
          bgCanvas.width = bw;
          bgCanvas.height = bh;
          bgGl.viewport(0, 0, bw, bh);
        }
      }
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);
    window.addEventListener('resize', handleResize);
    handleResize();

    const onContextLost = (e: Event) => e.preventDefault();
    canvas.addEventListener('webglcontextlost', onContextLost, false);

    // Multi-Transient DSP State & Vibe Adaptive Classifier
    let coreSpin = 0, flowPhase = 0, breathPhase = 0, orbitPhase = 0, sparklePhase = 0, bgPhase = 0;
    let subEnvelope = 0, smoothBass = 0, smoothMid = 0, vocalEnvelope = 0, smoothTreble = 0;
    let kickImpulse = 0, kickEnvelope = 0, snareImpulse = 0, snareEnvelope = 0;
    let dropEnergy = 0, shortEnergy = 0, longEnergy = 0;
    let beatDensity = 0, intensityEnv = 0.2, raveEnergy = 0, calmBlend = 0.75;
    let switchFlash = 0;
    let curPointerX = 0, curPointerY = 0, curHover = 0;
    let playBlend = isPlayingRef.current ? 1 : 0;

    let prevLowEnergy = 0, prevPunchEnergy = 0, prevSnareEnergy = 0;
    let kickCooldown = 0, snareCooldown = 0;
    let nextShockSlot = 0;
    let histIdx = 0;
    const lowHistory = new Float32Array(HISTORY_LEN);
    const fluxHistory = new Float32Array(HISTORY_LEN);
    const snareHistory = new Float32Array(HISTORY_LEN);
    const shocksData = new Float32Array([-1, 0, -1, 0, -1, 0, -1, 0]);
    const smoothBands = new Float32Array(16);

    const initPal = targetPaletteRef.current;
    const curCol1: RGB = [...initPal.c1];
    const curCol2: RGB = [...initPal.c2];
    const curCol3: RGB = [...initPal.c3];
    const curShape: ShapeWeights = [...targetShapeRef.current];

    let rafId = 0;
    let isInViewport = true;
    let lastTime = performance.now();
    let lastDrawnTime = 0;
    let centerSyncFrame = 0;
    let fpsFrames = 0;
    let fpsAccumMs = 0;
    let lastResizeDownscale = 0;

    const shouldPauseRender = () =>
      document.visibilityState === 'hidden' ||
      pausedRef.current ||
      (!showAmbientBackground && (nowPlayingOpenRef.current || zenStageOpenRef.current)) ||
      !isInViewport;

    const triggerShock = (strength: number) => {
      shocksData[nextShockSlot * 2 + 0] = 0.001;
      shocksData[nextShockSlot * 2 + 1] = strength;
      nextShockSlot = (nextShockSlot + 1) % 4;
    };

    const render = (now: number) => {
      if (shouldPauseRender()) {
        rafId = 0;
        return;
      }

      if (lowPowerRef.current && lastDrawnTime > 0 && now - lastDrawnTime < 33) {
        rafId = requestAnimationFrame(render);
        return;
      }
      lastDrawnTime = now;

      if (showAmbientBackground && (centerSyncFrame++ % 4 === 0)) {
        syncOrbCenter();
      }

      const rawDtMs = now - lastTime;
      const dt = Math.min(Math.max(rawDtMs * 0.001, 0.001), 0.05);
      lastTime = now;

      if (!lowPowerRef.current && rawDtMs > 0 && rawDtMs < 150) {
        fpsFrames++;
        fpsAccumMs += rawDtMs;
        if (fpsFrames >= 24) {
          const avgFps = (fpsFrames * 1000) / Math.max(1, fpsAccumMs);
          if (avgFps < 45 && dprScale > 0.5 && now - lastResizeDownscale > 2500) {
            dprScale = Math.max(0.5, Math.round((dprScale * 0.8) * 100) / 100);
            lastResizeDownscale = now;
            handleResize();
          }
          fpsFrames = 0;
          fpsAccumMs = 0;
        }
      }

      let rawSub = 0, rawPunch = 0, rawMid = 0, rawVocal = 0, rawSnareBand = 0, rawHigh = 0;
      let targetSub = 0, targetBass = 0, targetMid = 0, targetVocal = 0, targetTreble = 0;

      if (isPlayingRef.current) {
        const freqData: Uint8Array = audioVisualizer.isReady() ? audioVisualizer.getFrequencyData() : new Uint8Array(0);
        const len = freqData ? freqData.length : 0;
        if (len >= 12) {
          rawSub = (
            freqData[0] * 0.42 +
            freqData[1] * 0.30 +
            freqData[2] * 0.18 +
            freqData[3] * 0.10
          ) / 255;

          let sumPunch = 0, sumMid = 0, sumVocal = 0, sumSnare = 0, sumHigh = 0;
          const punchEnd = Math.min(12, len);
          const midStart = Math.min(14, len);
          const vocalEnd = Math.min(68, len);
          const midEnd = Math.min(84, len);
          const snareStart = Math.min(28, len);
          const snareEnd = Math.min(108, len);
          const highEnd = Math.min(210, len);

          for (let i = 1; i < punchEnd; i++) sumPunch += freqData[i];
          for (let i = midStart; i < midEnd; i++) sumMid += freqData[i];
          for (let i = midStart; i < vocalEnd; i++) sumVocal += freqData[i];
          for (let i = snareStart; i < snareEnd; i++) sumSnare += freqData[i];
          for (let i = midEnd; i < highEnd; i++) sumHigh += freqData[i];

          rawPunch = sumPunch / (Math.max(1, punchEnd - 1) * 255);
          rawMid = sumMid / (Math.max(1, midEnd - midStart) * 255);
          rawVocal = sumVocal / (Math.max(1, vocalEnd - midStart) * 255);
          rawSnareBand = sumSnare / (Math.max(1, snareEnd - snareStart) * 255);
          rawHigh = sumHigh / (Math.max(1, highEnd - midEnd) * 255);

          targetSub = softClip(shapeDynamic(rawSub * SUB_GAIN, 0.18, 1.55, 1.0), 1.0);
          targetBass = softClip(shapeDynamic(rawPunch * 1.18, 0.14, 1.45, 1.0), 1.0);
          targetMid = softClip(shapeDynamic(rawMid * MID_GAIN, 0.04, 1.22, 1.0), 1.0);
          targetVocal = softClip(shapeDynamic(rawVocal * 1.55, 0.04, 1.22, 1.0), 1.0);
          targetTreble = softClip(shapeDynamic(rawHigh * HIGH_GAIN, 0.03, 1.18, 1.0), 1.0);

          for (let b = 0; b < 16; b++) {
            const [s, e] = BAND_RANGES[b];
            const actualS = Math.min(s, len);
            const actualE = Math.min(e, len);
            let sum = 0;
            const count = Math.max(1, actualE - actualS);
            for (let k = actualS; k < actualE; k++) sum += freqData[k];
            const tBand = b / 15;
            const tiltBoost = 1.0 + Math.pow(tBand, 1.15) * 1.45;
            const bandFloor = 0.16 - tBand * 0.125;
            const bandGamma = 1.75 - tBand * 0.52;
            const rawBand = softClip(shapeDynamic((sum / (count * 255)) * tiltBoost, bandFloor, bandGamma, 1.0), 1.0);
            const rate = rawBand > smoothBands[b] ? 20.0 : 7.5;
            smoothBands[b] += (rawBand - smoothBands[b]) * (1 - Math.exp(-dt * rate));
          }
        } else {
          const t = now * 0.0022;
          targetSub = 0.22 + 0.14 * (Math.sin(t * 1.7) * 0.5 + 0.5);
          targetBass = 0.26 + 0.16 * (Math.sin(t * 2.1 + 0.7) * 0.5 + 0.5);
          targetMid = 0.28 + 0.14 * (Math.sin(t * 1.4 + 1.5) * 0.5 + 0.5);
          targetVocal = 0.26 + 0.15 * (Math.sin(t * 1.1 + 0.3) * 0.5 + 0.5);
          targetTreble = 0.20 + 0.12 * (Math.cos(t * 2.6) * 0.5 + 0.5);
          rawSub = targetSub * 0.55;
          rawPunch = targetBass * 0.55;
          rawSnareBand = targetMid * 0.5;
          for (let b = 0; b < 16; b++) {
            const synthBand = 0.18 + 0.22 * (Math.sin(t * 1.9 + b * 0.55) * 0.5 + 0.5);
            smoothBands[b] += (synthBand - smoothBands[b]) * (1 - Math.exp(-dt * 8.0));
          }
        }
      } else {
        for (let b = 0; b < 16; b++) smoothBands[b] *= Math.exp(-dt * 7.5);
      }

      // Kick + Snare Rolling Flux Detectors
      kickCooldown = Math.max(0, kickCooldown - dt);
      snareCooldown = Math.max(0, snareCooldown - dt);

      const lowEnergy = rawSub * 0.58 + rawPunch * 0.42;
      const flux = Math.max(0, lowEnergy - prevLowEnergy);
      prevLowEnergy = lowEnergy;

      const punchFlux = Math.max(0, rawPunch - prevPunchEnergy);
      prevPunchEnergy = rawPunch;
      const beatFlux = Math.max(flux, punchFlux * 1.15);

      const snareFlux = Math.max(0, rawSnareBand - prevSnareEnergy);
      prevSnareEnergy = rawSnareBand;

      let sumLow = 0, sumFlux = 0, sumSnareH = 0;
      for (let i = 0; i < HISTORY_LEN; i++) {
        sumLow += lowHistory[i];
        sumFlux += fluxHistory[i];
        sumSnareH += snareHistory[i];
      }
      const meanLow = sumLow / HISTORY_LEN;
      const meanFlux = sumFlux / HISTORY_LEN;
      const meanSnareH = sumSnareH / HISTORY_LEN;

      let varFlux = 0;
      for (let i = 0; i < HISTORY_LEN; i++) {
        const d = fluxHistory[i] - meanFlux;
        varFlux += d * d;
      }
      const stdFlux = Math.sqrt(varFlux / HISTORY_LEN);

      lowHistory[histIdx] = lowEnergy;
      fluxHistory[histIdx] = beatFlux;
      snareHistory[histIdx] = snareFlux;
      histIdx = (histIdx + 1) % HISTORY_LEN;

      beatDensity *= Math.exp(-dt * 0.50);
      if (isPlayingRef.current) {
        const fluxGate = Math.max(0.032 * KICK_GATE_MULT, meanFlux + 1.55 * KICK_GATE_MULT * stdFlux);
        const dropBeatHit = targetSub > 0.50 && beatFlux > Math.max(0.024, meanFlux + 1.15 * stdFlux);
        if (kickCooldown <= 0 && lowEnergy > 0.30 && ((beatFlux > fluxGate && lowEnergy > meanLow * 1.03) || dropBeatHit)) {
          const strength = Math.max(0.50, Math.min(1.12, beatFlux * 4.4 + targetSub * 0.52 + targetBass * 0.22));
          triggerShock(strength);
          kickImpulse = Math.max(kickImpulse, strength);
          beatDensity = Math.min(2.2, beatDensity + 0.32);
          kickCooldown = 0.29;
        }

        if (snareCooldown <= 0 && snareFlux > Math.max(0.034, meanSnareH * 1.95) && rawSnareBand > 0.16) {
          const sStrength = Math.max(0.38, Math.min(1.05, snareFlux * 6.0));
          snareImpulse = Math.max(snareImpulse, sStrength);
          beatDensity = Math.min(2.2, beatDensity + 0.14);
          snareCooldown = 0.21;
        }
      }

      if (pointerShockTriggerRef.current > 0) {
        triggerShock(pointerShockTriggerRef.current);
        kickImpulse = Math.max(kickImpulse, pointerShockTriggerRef.current * 0.5);
        pointerShockTriggerRef.current = 0;
      }

      if (switchFlashTriggerRef.current > 0) {
        switchFlash = Math.max(switchFlash, switchFlashTriggerRef.current);
        triggerShock(0.75);
        switchFlashTriggerRef.current = 0;
      }
      switchFlash *= Math.exp(-dt * 2.4);

      for (let i = 0; i < 4; i++) {
        const age = shocksData[i * 2];
        if (age > 0) {
          const nextAge = age + dt * 1.32;
          shocksData[i * 2] = nextAge >= 1.0 ? -1.0 : nextAge;
        }
      }

      kickImpulse *= Math.exp(-dt * 12.5);
      const kickRate = kickImpulse > kickEnvelope ? 36.0 : 10.5;
      kickEnvelope += (kickImpulse - kickEnvelope) * (1 - Math.exp(-dt * kickRate));

      snareImpulse *= Math.exp(-dt * 14.0);
      const snareRate = snareImpulse > snareEnvelope ? 42.0 : 12.0;
      snareEnvelope += (snareImpulse - snareEnvelope) * (1 - Math.exp(-dt * snareRate));

      subEnvelope += (targetSub - subEnvelope) * (1 - Math.exp(-dt * (targetSub > subEnvelope ? 18.0 : 6.5)));
      smoothBass += (targetBass - smoothBass) * (1 - Math.exp(-dt * (targetBass > smoothBass ? 18.0 : 7.0)));
      smoothMid += (targetMid - smoothMid) * (1 - Math.exp(-dt * (targetMid > smoothMid ? 16.0 : 6.5)));
      vocalEnvelope += (targetVocal - vocalEnvelope) * (1 - Math.exp(-dt * (targetVocal > vocalEnvelope ? 14.0 : 6.0)));
      smoothTreble += (targetTreble - smoothTreble) * (1 - Math.exp(-dt * (targetTreble > smoothTreble ? 22.0 : 8.5)));
      playBlend += ((isPlayingRef.current ? 1 : 0) - playBlend) * (1 - Math.exp(-dt * 3.8));

      // Smooth pointer interpolation
      const ptrLerp = 1 - Math.exp(-dt * 10.0);
      curPointerX += (pointerTargetRef.current[0] - curPointerX) * ptrLerp;
      curPointerY += (pointerTargetRef.current[1] - curPointerY) * ptrLerp;
      curHover += (hoverTargetRef.current - curHover) * (1 - Math.exp(-dt * 6.5));

      const instantEnergy = targetSub * 0.42 + targetBass * 0.26 + targetMid * 0.22 + targetTreble * 0.10;
      shortEnergy += (instantEnergy - shortEnergy) * (1 - Math.exp(-dt * 4.4));
      longEnergy += (instantEnergy - longEnergy) * (1 - Math.exp(-dt * 0.42));
      const energySurge = Math.max(0, Math.min(1, (shortEnergy - longEnergy) * 2.8));
      const sustainedPressure = smoothstep(0.28, 0.65, shortEnergy) * (0.45 + 0.55 * Math.max(targetSub, targetBass));
      const dropTarget = Math.max(0, Math.min(1.25, (sustainedPressure * 0.85 + energySurge * 0.65) * DROP_GLOW_BOOST));
      dropEnergy += (dropTarget - dropEnergy) * (1 - Math.exp(-dt * (dropTarget > dropEnergy ? 5.8 : 1.6)));

      // 100% Automatic Mood/Energy Adaptation (Calm <-> Groove <-> Drive <-> Rave Drop)
      const beatFactor = Math.max(0, Math.min(1, beatDensity / 1.10));
      let targetIntensity = Math.max(0.08, Math.min(1.25, shortEnergy * 0.78 + dropEnergy * 0.42 + beatFactor * 0.30));
      let targetRave = smoothstep(0.32, 0.72, dropEnergy * 0.62 + beatFactor * 0.38 + kickEnvelope * 0.22);
      let targetCalm = 1.0 - smoothstep(0.18, 0.44, shortEnergy * 0.65 + beatFactor * 0.45 + kickEnvelope * 0.25);

      if (!isPlayingRef.current) {
        targetIntensity = 0.08;
        targetRave = 0.0;
        targetCalm = 1.0;
      }

      intensityEnv += (targetIntensity - intensityEnv) * (1 - Math.exp(-dt * 3.8));
      raveEnergy += (targetRave - raveEnergy) * (1 - Math.exp(-dt * (targetRave > raveEnergy ? 4.4 : 1.5)));
      calmBlend += (targetCalm - calmBlend) * (1 - Math.exp(-dt * (targetCalm > calmBlend ? 1.8 : 3.2)));

      const targetPal = targetPaletteRef.current;
      const targetShape = targetShapeRef.current;
      const colorLerp = 1 - Math.exp(-dt * 2.8);
      const shapeLerp = 1 - Math.exp(-dt * 4.2);
      for (let i = 0; i < 3; i++) {
        curCol1[i] += (targetPal.c1[i] - curCol1[i]) * colorLerp;
        curCol2[i] += (targetPal.c2[i] - curCol2[i]) * colorLerp;
        curCol3[i] += (targetPal.c3[i] - curCol3[i]) * colorLerp;
        curShape[i] += (targetShape[i] - curShape[i]) * shapeLerp;
      }

      coreSpin += dt * (0.044 + playBlend * 0.036 + smoothMid * 0.072 + snareEnvelope * 0.085 + raveEnergy * 0.06);
      flowPhase += dt * (0.12 + playBlend * 0.14 + smoothMid * 0.38 + smoothBass * 0.14 + raveEnergy * 0.18);
      breathPhase += dt * (0.72 + playBlend * 0.16);
      orbitPhase += dt * (0.11 + playBlend * 0.09 + smoothMid * 0.44 + smoothTreble * 0.18 + snareEnvelope * 0.18 + raveEnergy * 0.22);
      sparklePhase += dt * (0.90 + smoothTreble * 2.8 + smoothMid * 0.7 + snareEnvelope * 1.4);
      bgPhase += dt * (0.20 + playBlend * 0.14 + dropEnergy * 0.22 + smoothMid * 0.14 + raveEnergy * 0.28);

      const shockBaseR = 0.345 + 0.175 * Math.tanh((subEnvelope * (0.115 + raveEnergy * 0.055) + dropEnergy * 0.036) / 0.175);

      if (bgGl && bgProg && bgLoc && bgVAO) {
        bgGl.useProgram(bgProg);
        bgGl.bindVertexArray(bgVAO);
        bgGl.uniform2f(bgLoc.resolution, bgCanvas!.width, bgCanvas!.height);
        bgGl.uniform2f(bgLoc.orbCenter, orbCenterNDC[0], orbCenterNDC[1]);
        bgGl.uniform1f(bgLoc.bgPhase, bgPhase);
        bgGl.uniform1f(bgLoc.subBass, subEnvelope);
        bgGl.uniform1f(bgLoc.mid, smoothMid);
        bgGl.uniform1f(bgLoc.vocal, vocalEnvelope);
        bgGl.uniform1f(bgLoc.treble, smoothTreble);
        bgGl.uniform1f(bgLoc.kick, kickEnvelope);
        bgGl.uniform1f(bgLoc.snare, snareEnvelope);
        bgGl.uniform1f(bgLoc.drop, dropEnergy);
        bgGl.uniform1f(bgLoc.intensity, intensityEnv);
        bgGl.uniform1f(bgLoc.raveEnergy, raveEnergy);
        bgGl.uniform1f(bgLoc.calmBlend, calmBlend);
        bgGl.uniform1f(bgLoc.switchFlash, switchFlash);
        bgGl.uniform2f(bgLoc.pointer, curPointerX, curPointerY);
        bgGl.uniform1f(bgLoc.hover, curHover);
        if (bgLoc.shocks) bgGl.uniform2fv(bgLoc.shocks, shocksData);
        bgGl.uniform3fv(bgLoc.col1, curCol1);
        bgGl.uniform3fv(bgLoc.col2, curCol2);
        bgGl.uniform3fv(bgLoc.col3, curCol3);
        bgGl.drawArrays(bgGl.TRIANGLES, 0, 6);
        bgGl.bindVertexArray(null);
      }

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);

      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(orbProg);
      gl.bindVertexArray(quadVAO);
      gl.uniform2f(orbLoc.resolution, canvas.width, canvas.height);
      gl.uniform1f(orbLoc.coreSpin, coreSpin);
      gl.uniform1f(orbLoc.flowPhase, flowPhase);
      gl.uniform1f(orbLoc.breathPhase, breathPhase);
      gl.uniform1f(orbLoc.subBass, subEnvelope);
      gl.uniform1f(orbLoc.bass, smoothBass);
      gl.uniform1f(orbLoc.mid, smoothMid);
      gl.uniform1f(orbLoc.vocal, vocalEnvelope);
      gl.uniform1f(orbLoc.treble, smoothTreble);
      gl.uniform1f(orbLoc.kick, kickEnvelope);
      gl.uniform1f(orbLoc.snare, snareEnvelope);
      gl.uniform1f(orbLoc.drop, dropEnergy);
      gl.uniform1f(orbLoc.playBlend, playBlend);
      gl.uniform1f(orbLoc.shockBaseR, shockBaseR);
      gl.uniform1f(orbLoc.switchFlash, switchFlash);
      gl.uniform1f(orbLoc.isZen, showAmbientBackground ? 1.0 : 0.0);
      gl.uniform1f(orbLoc.intensity, intensityEnv);
      gl.uniform1f(orbLoc.raveEnergy, raveEnergy);
      gl.uniform1f(orbLoc.calmBlend, calmBlend);
      gl.uniform2f(orbLoc.pointer, curPointerX, curPointerY);
      gl.uniform1f(orbLoc.hover, curHover);
      gl.uniform3fv(orbLoc.shapeWeights, curShape);
      if (orbLoc.bands) gl.uniform1fv(orbLoc.bands, smoothBands);
      if (orbLoc.shocks) gl.uniform2fv(orbLoc.shocks, shocksData);
      gl.uniform3fv(orbLoc.col1, curCol1);
      gl.uniform3fv(orbLoc.col2, curCol2);
      gl.uniform3fv(orbLoc.col3, curCol3);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(particleProg);
      gl.bindVertexArray(particleVAO);
      gl.uniform2f(partLoc.resolution, canvas.width, canvas.height);
      gl.uniform1f(partLoc.orbitPhase, orbitPhase);
      gl.uniform1f(partLoc.flowPhase, flowPhase);
      gl.uniform1f(partLoc.sparklePhase, sparklePhase);
      gl.uniform1f(partLoc.subBass, subEnvelope);
      gl.uniform1f(partLoc.mid, smoothMid);
      gl.uniform1f(partLoc.treble, smoothTreble);
      gl.uniform1f(partLoc.kick, kickEnvelope);
      gl.uniform1f(partLoc.snare, snareEnvelope);
      gl.uniform1f(partLoc.drop, dropEnergy);
      gl.uniform1f(partLoc.raveEnergy, raveEnergy);
      gl.uniform1f(partLoc.calmBlend, calmBlend);
      gl.uniform1f(partLoc.shockBaseR, shockBaseR);
      gl.uniform2f(partLoc.pointer, curPointerX, curPointerY);
      gl.uniform1f(partLoc.hover, curHover);
      gl.uniform3fv(partLoc.shapeWeights, curShape);
      if (partLoc.shocks) gl.uniform2fv(partLoc.shocks, shocksData);
      gl.uniform1f(partLoc.dpr, currentDpr);
      gl.uniform3fv(partLoc.col1, curCol1);
      gl.uniform3fv(partLoc.col2, curCol2);
      gl.uniform3fv(partLoc.col3, curCol3);
      const activeParticleCount = lowPowerRef.current ? Math.floor(PARTICLE_COUNT / 2) : PARTICLE_COUNT;
      gl.drawArrays(gl.POINTS, 0, activeParticleCount);
      gl.bindVertexArray(null);

      if (!shouldPauseRender()) {
        rafId = requestAnimationFrame(render);
      } else {
        rafId = 0;
      }
    };

    const startRenderLoop = () => {
      if (rafId === 0 && !shouldPauseRender()) {
        lastTime = performance.now();
        lastDrawnTime = 0;
        rafId = requestAnimationFrame(render);
      }
    };
    const stopRenderLoop = () => {
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    resumeLoopRef.current = startRenderLoop;

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') stopRenderLoop();
      else startRenderLoop();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    let viewObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      viewObserver = new IntersectionObserver(
        (entries) => {
          isInViewport = entries[0]?.isIntersecting ?? true;
          if (!isInViewport) stopRenderLoop();
          else startRenderLoop();
        },
        { threshold: 0.01 }
      );
      viewObserver.observe(container);
    }

    startRenderLoop();

    return () => {
      resumeLoopRef.current = null;
      stopRenderLoop();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      viewObserver?.disconnect();
      resizeObserver.disconnect();
      window.removeEventListener('resize', handleResize);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      gl.deleteBuffer(quadBuf);
      gl.deleteBuffer(partBuf);
      gl.deleteVertexArray(quadVAO);
      gl.deleteVertexArray(particleVAO);
      gl.deleteProgram(orbProg);
      gl.deleteProgram(particleProg);
      if (bgGl) {
        if (bgBuf) bgGl.deleteBuffer(bgBuf);
        if (bgVAO) bgGl.deleteVertexArray(bgVAO);
        if (bgProg) bgGl.deleteProgram(bgProg);
      }
    };
  }, [showAmbientBackground]);

  return (
    <>
      {showAmbientBackground && (
        <canvas
          ref={bgCanvasRef}
          className="fixed inset-0 w-full h-full pointer-events-none z-0"
          aria-hidden="true"
        />
      )}

      <div
        ref={containerRef}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onPointerDown={handlePointerDown}
        className={`relative w-full aspect-square max-w-[420px] sm:max-w-[460px] flex items-center justify-center select-none mx-auto overflow-visible ${
          hideCenterButton ? 'cursor-pointer' : ''
        } ${className || ''}`}
        onClick={hideCenterButton ? onTogglePlay : undefined}
      >
        <canvas
          ref={canvasRef}
          className="absolute inset-0 w-full h-full block pointer-events-none z-[2]"
          aria-hidden="true"
        />

        {!hideCenterButton && (
          <div className="relative z-10 flex items-center justify-center">
            <span
              className={`absolute -inset-1.5 rounded-full border border-white/25 pointer-events-none transition-opacity duration-500 ${
                effectiveIsPlaying ? 'opacity-100 animate-pulse' : 'opacity-0'
              }`}
            />
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={effectiveIsPlaying ? 'Пауза' : 'Воспроизвести Мою Волну'}
              className="relative w-[60px] h-[60px] rounded-full flex items-center justify-center cursor-pointer outline-none
                bg-[#10131C]/40 backdrop-blur-xl border border-white/20
                shadow-[0_12px_36px_rgba(0,0,0,0.45),inset_0_1px_1px_rgba(255,255,255,0.28)]
                transition-all duration-200 ease-out
                hover:scale-105 hover:border-white/35 active:scale-95
                focus-visible:ring-2 focus-visible:ring-white/60"
            >
              <svg
                className={`w-6 h-6 ml-0.5 text-white transition-all duration-300 ease-out absolute ${
                  effectiveIsPlaying ? 'opacity-0 scale-75' : 'opacity-100 scale-100'
                }`}
                viewBox="0 0 24 24"
                fill="currentColor"
              >
                <path d="M7.5 5.25c0-.86.94-1.39 1.68-.95l10.5 6.25a1.1 1.1 0 010 1.9l-10.5 6.25c-.74.44-1.68-.09-1.68-.95V5.25z" />
              </svg>
              <svg
                className={`w-6 h-6 text-white transition-all duration-300 ease-out absolute ${
                  effectiveIsPlaying ? 'opacity-100 scale-100' : 'opacity-0 scale-75'
                }`}
                viewBox="0 0 24 24"
                fill="currentColor"
              >
                <rect x="6.5" y="5" width="3.8" height="14" rx="1.6" />
                <rect x="13.7" y="5" width="3.8" height="14" rx="1.6" />
              </svg>
            </button>
          </div>
        )}
      </div>
    </>
  );
};

export default WaveVisualizerOrb;
