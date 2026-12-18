// ==========================================
// formulaHud.js : 좌측 실시간 물리 수식 대입 패널 및 접기/펼치기 토글
// ==========================================
let lastFormulaUpdate = 0;

function updateFormulaHUD(now, micInstP, micRmsP, micDispMag, avgWallRef, avgWallAbs) {
  if (now - lastFormulaUpdate < 60) return;
  lastFormulaUpdate = now;

  const containerEl = document.getElementById('formula-content');
  const badgeEl = document.getElementById('interference-badge');
  const speakers = roomMgr.speakers;

  if (speakers.length === 0) {
    badgeEl.textContent = '음원 대기 중';
    badgeEl.style.background = '#334155';
    badgeEl.style.color = '#cbd5e1';
    containerEl.innerHTML = `<div class="formula-empty">우측에서 [+ 음원 추가]를 눌러 음원을 배치하면 마이크 위치 기준 6가지 물리 공식과 실시간 대입값이 표시됩니다.</div>`;
    return;
  }

  const mp = roomMgr.micMesh.position;
  const s1 = speakers[0];
  const f1 = s1.userData.freq || 180;
  const lam1 = PhysicsEngine.SPEED_OF_SOUND / f1;
  const k1 = (2 * Math.PI) / lam1;
  const r1 = Math.max(0.05, mp.distanceTo(s1.position));
  const a1 = s1.userData.amp !== undefined ? s1.userData.amp : 1.0;
  const att1 = a1 / r1;

  const c1 = `
    <div class="formula-card">
      <div class="f-label">① 파장 및 파수 관계식 (1m 기준 · 음원 #1)</div>
      <div class="f-sym">λ = v / f , &nbsp;&nbsp; k = 2π / λ</div>
      <div class="f-sub">
        λ = ${PhysicsEngine.SPEED_OF_SOUND.toFixed(1)} / ${f1.toFixed(0)} = <strong>${lam1.toFixed(2)} m</strong>, &nbsp;
        k = 2π / ${lam1.toFixed(2)} = <strong>${k1.toFixed(2)} rad/m</strong>
      </div>
    </div>
  `;

  const c2 = `
    <div class="formula-card">
      <div class="f-label">② 3차원 구면파 거리 감쇠 법칙 (1/r 감쇠)</div>
      <div class="f-sym">P_amp(r) = A₀ / r</div>
      <div class="f-sub">
        P_amp(${r1.toFixed(2)} m) = ${a1.toFixed(2)} / ${r1.toFixed(2)} = <strong>${att1.toFixed(3)} Pa</strong>
      </div>
    </div>
  `;

  const c3 = `
    <div class="formula-card">
      <div class="f-label">③ 3차원 파동 방정식 (FDTD 격자 전파 & 고립계 감쇠)</div>
      <div class="f-sym">∂²P/∂t² = v²(∂²P/∂x² + ∂²P/∂y² + ∂²P/∂z²) - γ(∂P/∂t)</div>
      <div class="f-sub">
        c = ${PhysicsEngine.SPEED_OF_SOUND.toFixed(1)} m/s, &nbsp; γ = ${state.damping.toFixed(1)}% &nbsp;→&nbsp; 마이크 순간 음압 P(t) = <strong>${micInstP >= 0 ? '+' : ''}${micInstP.toFixed(3)} Pa</strong>
      </div>
    </div>
  `;

  let c4 = '';
  if (speakers.length >= 2) {
    const s2 = speakers[1];
    const f2 = s2.userData.freq || 180;
    const r2 = Math.max(0.05, mp.distanceTo(s2.position));
    const deltaR = Math.abs(r1 - r2);
    const halfLam = lam1 * 0.5;
    const deltaPhase0 = Math.abs((s1.userData.phase || 0) - (s2.userData.phase || 0)) % 360;
    const phasePathShift = ((deltaPhase0 > 180 ? 360 - deltaPhase0 : deltaPhase0) / 360) * lam1;
    const halfWaveMultiple = (deltaR + phasePathShift) / halfLam;

    const roomCenterRef = new THREE.Vector3();
    const cCorners = roomMgr.roomCorners;
    if (cCorners && cCorners.length >= 8) {
      for (let cIdx = 0; cIdx < 8; cIdx++) roomCenterRef.add(cCorners[cIdx]);
      roomCenterRef.multiplyScalar(1 / 8);
    }
    const refWallPlanes = [];
    if (cCorners && cCorners.length >= 8 && roomMgr.wallDefs) {
      for (let w = 0; w < roomMgr.wallDefs.length; w++) {
        const wDef = roomMgr.wallDefs[w];
        const ref = wDef.ref || 0;
        if (ref <= 0.005) continue;
        const p0 = cCorners[wDef.idx[0]];
        const p1 = cCorners[wDef.idx[1]];
        const p2 = cCorners[wDef.idx[2]];
        const normal = new THREE.Vector3()
          .subVectors(p1, p0)
          .cross(new THREE.Vector3().subVectors(p2, p0));
        if (normal.lengthSq() < 1e-8) continue;
        normal.normalize();
        if (normal.dot(new THREE.Vector3().subVectors(roomCenterRef, p0)) < 0) {
          normal.negate();
        }
        refWallPlanes.push({ point: p0, normal, ref });
      }
    }

    let powerRef = 0;
    for (let i = 0; i < speakers.length; i++) {
      const sp = speakers[i];
      const dist = Math.max(0.05, mp.distanceTo(sp.position));
      const spAmp = sp.userData.amp !== undefined ? sp.userData.amp : 1.0;
      let trans = 1.0;
      for (let o = 0; o < roomMgr.obstacles.length; o++) {
        const obs = roomMgr.obstacles[o];
        if (PhysicsEngine.segmentIntersectsBox(sp.position.x, sp.position.y, sp.position.z, mp.x, mp.y, mp.z, obs)) {
          const rObs = obs.userData.ref !== undefined ? obs.userData.ref : 0.85;
          const aObs = obs.userData.abs !== undefined ? obs.userData.abs : 0.15;
          trans *= Math.max(0, 1.0 - rObs - aObs);
        }
      }
      const pSingle = (spAmp * trans) / dist;
      powerRef += pSingle * pSingle;

      for (let wp = 0; wp < refWallPlanes.length; wp++) {
        const { point, normal, ref } = refWallPlanes[wp];
        const signedDist = new THREE.Vector3().subVectors(sp.position, point).dot(normal);
        if (signedDist <= 0) continue;
        const mirroredPos = sp.position.clone().addScaledVector(normal, -2 * signedDist);
        const rMir = Math.max(0.05, mirroredPos.distanceTo(mp));
        const pRefl = (spAmp * ref) / rMir;
        powerRef += pRefl * pRefl;
      }
    }
    const pRef = Math.max(1e-4, Math.sqrt(powerRef));
    const energyRatio = micRmsP / pRef;

    const isSameFreq = Math.abs(f1 - f2) < 1.5;

    if (energyRatio < 0.65) {
      badgeEl.textContent = `🔇 상쇄 간섭 (기준 대비 ${Math.round(energyRatio * 100)}%)`;
      badgeEl.style.background = '#1d4ed8';
      badgeEl.style.color = '#fff';
    } else if (energyRatio > 1.25) {
      badgeEl.textContent = `🔊 보강 간섭 (기준 대비 ${Math.round(energyRatio * 100)}%)`;
      badgeEl.style.background = '#dc2626';
      badgeEl.style.color = '#fff';
    } else {
      badgeEl.textContent = isSameFreq
        ? `〰️ 부분 간섭 (기준 대비 ${Math.round(energyRatio * 100)}%)`
        : `〰️ 맥놀이 간섭 (Δf = ${Math.abs(f1 - f2).toFixed(0)} Hz)`;
      badgeEl.style.background = '#0f766e';
      badgeEl.style.color = '#fff';
    }

    if (isSameFreq) {
      const nearestInt = Math.round(halfWaveMultiple);
      const parityText = (nearestInt % 2 === 0) ? `짝수 배(${nearestInt}배 → 이론 보강)` : `홀수 배(${nearestInt}배 → 이론 상쇄)`;
      c4 = `
        <div class="formula-card">
          <div class="f-label">④ 교과서 경로차(Δr) 및 상대 음압 비율 판정</div>
          <div class="f-sym">Δr = |r₁ - r₂| = (λ/2) × N , &nbsp;&nbsp; 비율 = P_rms / P_ref</div>
          <div class="f-sub">
            Δr = <strong>${deltaR.toFixed(2)} m</strong> = 반파장(${halfLam.toFixed(2)} m)의 <strong>${halfWaveMultiple.toFixed(2)}배 [${parityText}]</strong><br/>
            실측 P_rms = <strong>${micRmsP.toFixed(3)} Pa</strong> (기준 대비 <strong>${Math.round(energyRatio * 100)}%</strong>)
          </div>
        </div>
      `;
    } else {
      const fBeat = Math.abs(f1 - f2);
      c4 = `
        <div class="formula-card">
          <div class="f-label">④ 이종 진동수 맥놀이(Beat) 및 상대 음압 비율 판정</div>
          <div class="f-sym">f_beat = |f₁ - f₂| , &nbsp;&nbsp; 비율 = P_rms / P_ref</div>
          <div class="f-sub">
            맥놀이 진동수 f_beat = |${f1.toFixed(0)} - ${f2.toFixed(0)}| = <strong>${fBeat.toFixed(1)} Hz</strong> (주기 ${(1 / Math.max(0.1, fBeat)).toFixed(2)} s)<br/>
            실측 P_rms = <strong>${micRmsP.toFixed(3)} Pa</strong> (기준 대비 <strong>${Math.round(energyRatio * 100)}%</strong>)
          </div>
        </div>
      `;
    }
  } else {
    badgeEl.textContent = '단일 음원 전파·반사 중';
    badgeEl.style.background = '#0284c7';
    badgeEl.style.color = '#fff';

    c4 = `
      <div class="formula-card">
        <div class="f-label">④ 마이크 실효 음압(RMS)</div>
        <div class="f-sym">P_rms = √( ⟨P(t)²⟩ )</div>
        <div class="f-sub">
          음원 #1 거리 r₁ = ${r1.toFixed(2)} m (벽면 반사파 포함) → P_rms = <strong>${micRmsP.toFixed(3)} Pa</strong>
        </div>
      </div>
    `;
  }

  const rPct = Math.round(avgWallRef * 100);
  const aPct = Math.round(avgWallAbs * 100);
  const tPct = Math.max(0, 100 - rPct - aPct);
  const c5 = `
    <div class="formula-card">
      <div class="f-label">⑤ 경계면 에너지 보존 (반사율 R + 흡수율 A + 투과율 T = 100%)</div>
      <div class="f-sym">R + A + T = 1 , &nbsp;&nbsp; T = max(0, 1 - R - A)</div>
      <div class="f-sub">
        평균 벽면: R = <strong>${rPct}%</strong>, &nbsp; A = <strong>${aPct}%</strong>, &nbsp; T = <strong>${tPct}%</strong><br/>
        경계 위상: <strong>${state.reflectionType === 'free' ? '자유단 반사 (Δφ = 0, 위상 유지)' : '고정단 반사 (Δφ = π, 위상 반전)'}</strong>
      </div>
    </div>
  `;

  const c6 = `
    <div class="formula-card">
      <div class="f-label">⑥ 종파 매질 변위 (음압 기울기 기반 입자 진동)</div>
      <div class="f-sym">Δx⃗ = -C · ∇P(x, y, z, t)</div>
      <div class="f-sub">
        마이크 위치 매질 변위 크기 |Δx⃗| = <strong>${(micDispMag * 100).toFixed(2)} cm</strong>
      </div>
    </div>
  `;

  containerEl.innerHTML = c1 + c2 + c3 + c4 + c5 + c6;
}

(function initFormulaPanelToggle() {
  const contentEl = document.getElementById('formula-content');
  if (!contentEl || !contentEl.parentElement) return;

  const panelEl = contentEl.parentElement;
  const headerEl = panelEl.firstElementChild;
  if (!headerEl) return;

  headerEl.style.cursor = 'pointer';
  headerEl.style.userSelect = 'none';
  headerEl.title = '클릭하여 수식 패널 접기/펼치기';

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.textContent = '접기 ▲';
  toggleBtn.style.cssText = 'margin-left:8px; padding:2px 7px; font-size:11px; border-radius:4px; border:1px solid #475569; background:#1e293b; color:#cbd5e1; cursor:pointer;';
  headerEl.appendChild(toggleBtn);

  let isCollapsed = false;
  const togglePanel = (e) => {
    e.stopPropagation();
    isCollapsed = !isCollapsed;
    contentEl.style.display = isCollapsed ? 'none' : '';
    toggleBtn.textContent = isCollapsed ? '펼치기 ▼' : '접기 ▲';
  };

  headerEl.addEventListener('click', togglePanel);
  toggleBtn.addEventListener('click', togglePanel);
})();

let lastSliceDraw = 0;

function ensureSlicePanelUI() {
  const formulaContent = document.getElementById('formula-content');
  if (!formulaContent || !formulaContent.parentElement) return null;

  let sliceBox = document.getElementById('slice-pattern-panel');
  if (sliceBox) return sliceBox;

  sliceBox = document.createElement('div');
  sliceBox.id = 'slice-pattern-panel';
  sliceBox.style.cssText = 'margin-top:10px; padding:10px; border-radius:8px; border:1px solid #334155; background:#0f172a; color:#e2e8f0; font-size:12px;';
  sliceBox.innerHTML = `
    <div style="font-weight:700; margin-bottom:6px;">단면 보강·상쇄 패턴 뷰어</div>
    <div style="display:flex; gap:6px; margin-bottom:6px; flex-wrap:wrap;">
      <select id="slice-plane-select" style="background:#1e293b; color:#f8fafc; border:1px solid #475569; border-radius:4px; padding:3px 6px;">
        <option value="xy">XY 면 (Z 고정)</option>
        <option value="xz">XZ 면 (Y 고정)</option>
        <option value="yz">YZ 면 (X 고정)</option>
      </select>
      <select id="slice-metric-select" style="background:#1e293b; color:#f8fafc; border:1px solid #475569; border-radius:4px; padding:3px 6px;">
        <option value="wave">마루(+) / 골(-) 파동</option>
        <option value="interf">보강·상쇄 간섭비</option>
      </select>
    </div>
    <div style="display:flex; align-items:center; gap:8px; margin-bottom:6px;">
      <span id="slice-axis-label">Z =</span>
      <input id="slice-coord-slider" type="range" min="-2" max="2" step="0.05" value="0" style="flex:1;" />
      <span id="slice-coord-val">0.00 m</span>
    </div>
    <canvas id="slice-pattern-canvas" width="260" height="220" style="width:100%; height:auto; border-radius:6px; border:1px solid #334155; background:#020617; display:block;"></canvas>
    <div id="slice-legend-note" style="margin-top:5px; font-size:11px; color:#94a3b8;"></div>
  `;

  formulaContent.parentElement.appendChild(sliceBox);

  const planeSel = document.getElementById('slice-plane-select');
  const metricSel = document.getElementById('slice-metric-select');
  const slider = document.getElementById('slice-coord-slider');

  planeSel.addEventListener('change', () => {
    state.slicePlane = planeSel.value;
    lastSliceDraw = 0;
  });
  metricSel.addEventListener('change', () => {
    state.sliceMetric = metricSel.value;
    lastSliceDraw = 0;
  });
  slider.addEventListener('input', () => {
    state.sliceCoord = parseFloat(slider.value) || 0;
    lastSliceDraw = 0;
  });

  return sliceBox;
}

function updateSliceView(now, simTime, speed, dampingRatio) {
  if (now - lastSliceDraw < 60) return;
  lastSliceDraw = now;

  const panel = ensureSlicePanelUI();
  if (!panel || typeof sampleCrossSectionGrid !== 'function' || typeof roomMgr === 'undefined') return;

  const data = sampleCrossSectionGrid(
    state.slicePlane,
    state.sliceCoord,
    state.sliceMetric,
    simTime,
    speed,
    dampingRatio,
    roomMgr.speakers,
    roomMgr.roomCorners,
    roomMgr.wallDefs
  );
  if (!data) return;

  const slider = document.getElementById('slice-coord-slider');
  const axisLabel = document.getElementById('slice-axis-label');
  const coordVal = document.getElementById('slice-coord-val');
  const noteEl = document.getElementById('slice-legend-note');
  const canvas = document.getElementById('slice-pattern-canvas');
  const ctx = canvas.getContext('2d');

  const axisChar = state.slicePlane === 'xy' ? 'Z' : (state.slicePlane === 'xz' ? 'Y' : 'X');
  const axMin = state.slicePlane === 'xy' ? data.bounds.minZ : (state.slicePlane === 'xz' ? data.bounds.minY : data.bounds.minX);
  const axMax = state.slicePlane === 'xy' ? data.bounds.maxZ : (state.slicePlane === 'xz' ? data.bounds.maxY : data.bounds.maxX);

  slider.min = axMin.toFixed(2);
  slider.max = axMax.toFixed(2);
  slider.value = data.clampedCoord.toFixed(2);
  state.sliceCoord = data.clampedCoord;

  axisLabel.textContent = `${axisChar} =`;
  coordVal.textContent = `${data.clampedCoord.toFixed(2)} m`;

  const res = data.res;
  const offCanvas = document.createElement('canvas');
  offCanvas.width = res;
  offCanvas.height = res;
  const offCtx = offCanvas.getContext('2d');
  const imgData = offCtx.createImageData(res, res);

  for (let iv = 0; iv < res; iv++) {
    const drawRow = res - 1 - iv;
    for (let iu = 0; iu < res; iu++) {
      const val = data.values[iv * res + iu];
      const pIdx = (drawRow * res + iu) * 4;
      let r = 0, g = 0, b = 0;

      if (state.sliceMetric === 'interf') {
        const t = Math.max(0, Math.min(1, val / 1.25));
        r = Math.round((0.12 + 0.88 * t) * 255);
        g = Math.round((0.35 + 0.45 * t) * 255);
        b = Math.round((0.85 - 0.55 * t) * 255);
      } else {
        if (val >= 0) {
          r = Math.round(24 + 231 * val);
          g = Math.round(32 + 48 * val);
          b = Math.round(48 + 20 * (1 - val));
        } else {
          const mag = -val;
          r = Math.round(24 + 20 * mag);
          g = Math.round(32 + 120 * mag);
          b = Math.round(48 + 207 * mag);
        }
      }

      imgData.data[pIdx] = r;
      imgData.data[pIdx + 1] = g;
      imgData.data[pIdx + 2] = b;
      imgData.data[pIdx + 3] = 255;
    }
  }

  offCtx.putImageData(imgData, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(offCanvas, 0, 0, canvas.width, canvas.height);

  const s1 = roomMgr.speakers[0];
  const f1 = (s1 && s1.userData.freq) || 180;
  const lam = PhysicsEngine.SPEED_OF_SOUND / f1;
  noteEl.textContent = state.sliceMetric === 'wave'
    ? `빨강: 마루(+) · 파랑: 골(-) | ${data.uLabel} [${data.uMin.toFixed(1)}~${data.uMax.toFixed(1)}], ${data.vLabel} [${data.vMin.toFixed(1)}~${data.vMax.toFixed(1)}] | λ=${lam.toFixed(2)}m`
    : `밝은 주황/빨강: 보강 우세 · 어두운 파랑: 상쇄 우세 | λ/2=${(lam * 0.5).toFixed(2)}m 간격 대조용`;
}