// ==========================================
// main.js : 씬 초기화, 개별 음원 인스펙터, 경계 조건 물리 루프, 실시간 수식 대입 HUD
// ==========================================
const container = document.getElementById('canvas-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070b14);

const camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 100);
camera.position.set(8.5, 6.5, 9.5);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
container.appendChild(renderer.domElement);

const orbit = new THREE.OrbitControls(camera, renderer.domElement);
orbit.target.set(0, 1.5, 0);
orbit.enableDamping = true;

const transformControls = new THREE.TransformControls(camera, renderer.domElement);
transformControls.setSize(0.85);
scene.add(transformControls);
transformControls.addEventListener('dragging-changed', (e) => {
  orbit.enabled = !e.value;
});

scene.add(new THREE.AmbientLight(0xffffff, 0.8));
const dirLight = new THREE.DirectionalLight(0xffffff, 0.7);
dirLight.position.set(6, 12, 8);
scene.add(dirLight);

const roomMgr = new RoomManager(scene);

const state = {
  speed: 1.0,
  damping: 1.0,
  time: 0
};

let selectedObject = null;
const wallProxy = new THREE.Object3D();
scene.add(wallProxy);
let lastWallProxyPos = new THREE.Vector3();

// 슬라이더 <-> 숫자 입력칸 양방향 동기화
function bindSliderAndNumber(sliderId, numberId, onChange) {
  const slider = document.getElementById(sliderId);
  const num = document.getElementById(numberId);
  if (!slider || !num) return;

  slider.addEventListener('input', () => {
    const val = Number(slider.value);
    num.value = val;
    onChange(val);
  });

  num.addEventListener('input', () => {
    const val = Number(num.value);
    if (Number.isNaN(val)) return;
    slider.value = val;
    onChange(val);
  });
}

// 좌표 숫자 입력칸 동기화
function bindCoordInputs(obj) {
  ['x', 'y', 'z'].forEach(axis => {
    const el = document.getElementById(`coord-${axis}`);
    if (!el) return;
    el.addEventListener('input', () => {
      const val = Number(el.value);
      if (!Number.isNaN(val)) obj.position[axis] = val;
    });
  });
}

transformControls.addEventListener('objectChange', () => {
  if (!selectedObject) return;
  if (selectedObject.userData.type === 'wall') {
    const delta = new THREE.Vector3().subVectors(wallProxy.position, lastWallProxyPos);
    selectedObject.userData.wallDef.idx.forEach(idx => {
      roomMgr.roomCorners[idx].add(delta);
    });
    lastWallProxyPos.copy(wallProxy.position);
    roomMgr.rebuildRoomGeometry(selectedObject);
  } else {
    // 기즈모로 이동 시 인스펙터 좌표 입력칸 실시간 갱신
    ['x', 'y', 'z'].forEach(axis => {
      const el = document.getElementById(`coord-${axis}`);
      if (el) el.value = selectedObject.position[axis].toFixed(2);
    });
  }
});

// ==========================================
// 3D 오브젝트 선택 & 인스펙터
// ==========================================
function selectObject(obj) {
  selectedObject = obj;
  const typeBadge = document.getElementById('insp-type');
  const body = document.getElementById('inspector-body');

  if (obj.userData.type === 'wall') {
    const wDef = obj.userData.wallDef;
    typeBadge.textContent = '벽면';
    typeBadge.style.background = '#0284c7';
    typeBadge.style.color = '#fff';

    const center = new THREE.Vector3();
    wDef.idx.forEach(i => center.add(roomMgr.roomCorners[i]));
    center.multiplyScalar(0.25);
    wallProxy.position.copy(center);
    lastWallProxyPos.copy(center);
    transformControls.attach(wallProxy);

    const rPct = Math.round(wDef.ref * 100);
    const aPct = Math.round(wDef.abs * 100);
    const tPct = Math.max(0, 100 - rPct - aPct);

    body.innerHTML = `
      <div style="font-size:12px; font-weight:700; color:#38bdf8; margin-bottom:4px;">${wDef.name}</div>
      <div class="control-row">
        <div class="control-header"><span>이 벽면의 반사율 (R)</span><span class="unit-label">%</span></div>
        <div class="input-pair">
          <input type="range" id="inp-w-ref" min="0" max="100" step="1" value="${rPct}" />
          <input type="number" id="num-w-ref" min="0" max="100" step="1" value="${rPct}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>이 벽면의 흡수율 (A)</span><span class="unit-label">%</span></div>
        <div class="input-pair">
          <input type="range" id="inp-w-abs" min="0" max="100" step="1" value="${aPct}" />
          <input type="number" id="num-w-abs" min="0" max="100" step="1" value="${aPct}" />
        </div>
      </div>
      <div style="font-size:11px; color:#94a3b8; display:flex; justify-content:space-between; background:#0f172a; padding:4px 8px; border-radius:4px;">
        <span>투과(유출)율 T = 100% - R - A :</span>
        <strong id="insp-w-trans" style="color:#38bdf8;">${tPct}%</strong>
      </div>
      <div class="control-row">
        <div class="control-header"><span>벽면 가로 확장 배율</span><span class="unit-label">x</span></div>
        <div class="input-pair">
          <input type="range" id="inp-w-sw" min="0.5" max="2.2" step="0.05" value="${wDef.scaleW}" />
          <input type="number" id="num-w-sw" min="0.3" max="4.0" step="0.05" value="${wDef.scaleW}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>벽면 세로 확장 배율</span><span class="unit-label">x</span></div>
        <div class="input-pair">
          <input type="range" id="inp-w-sh" min="0.5" max="2.2" step="0.05" value="${wDef.scaleH}" />
          <input type="number" id="num-w-sh" min="0.3" max="4.0" step="0.05" value="${wDef.scaleH}" />
        </div>
      </div>
    `;

    const syncWallRAT = (changed, val) => {
      let r = Math.round(wDef.ref * 100);
      let a = Math.round(wDef.abs * 100);
      if (changed === 'r') {
        r = THREE.MathUtils.clamp(Math.round(val), 0, 100);
        if (r + a > 100) a = 100 - r;
      } else {
        a = THREE.MathUtils.clamp(Math.round(val), 0, 100);
        if (r + a > 100) r = 100 - a;
      }
      wDef.ref = r / 100;
      wDef.abs = a / 100;
      document.getElementById('inp-w-ref').value = r;
      document.getElementById('num-w-ref').value = r;
      document.getElementById('inp-w-abs').value = a;
      document.getElementById('num-w-abs').value = a;
      document.getElementById('insp-w-trans').textContent = `${100 - r - a}%`;
      roomMgr.rebuildRoomGeometry(selectedObject);
    };

    bindSliderAndNumber('inp-w-ref', 'num-w-ref', (val) => syncWallRAT('r', val));
    bindSliderAndNumber('inp-w-abs', 'num-w-abs', (val) => syncWallRAT('a', val));

    const applyWallScale = (newSW, newSH) => {
      if (newSW <= 0.1 || newSH <= 0.1) return;
      const c = new THREE.Vector3();
      wDef.idx.forEach(i => c.add(roomMgr.roomCorners[i]));
      c.multiplyScalar(0.25);

      const ratioW = newSW / wDef.scaleW;
      const ratioH = newSH / wDef.scaleH;
      const p0 = roomMgr.roomCorners[wDef.idx[0]];
      const p1 = roomMgr.roomCorners[wDef.idx[1]];
      const p3 = roomMgr.roomCorners[wDef.idx[3]];
      const axisW = new THREE.Vector3().subVectors(p1, p0).normalize();
      const axisH = new THREE.Vector3().subVectors(p3, p0).normalize();

      wDef.idx.forEach(idx => {
        const v = roomMgr.roomCorners[idx].clone().sub(c);
        const compW = v.dot(axisW);
        const compH = v.dot(axisH);
        const rest = v.clone().sub(axisW.clone().multiplyScalar(compW)).sub(axisH.clone().multiplyScalar(compH));
        roomMgr.roomCorners[idx].copy(c)
          .add(rest)
          .add(axisW.clone().multiplyScalar(compW * ratioW))
          .add(axisH.clone().multiplyScalar(compH * ratioH));
      });

      wDef.scaleW = newSW;
      wDef.scaleH = newSH;
      roomMgr.rebuildRoomGeometry(selectedObject);
    };

    bindSliderAndNumber('inp-w-sw', 'num-w-sw', (val) => applyWallScale(val, wDef.scaleH));
    bindSliderAndNumber('inp-w-sh', 'num-w-sh', (val) => applyWallScale(wDef.scaleW, val));

  } else if (obj.userData.type === 'obstacle') {
    typeBadge.textContent = '장애물';
    typeBadge.style.background = '#e11d48';
    typeBadge.style.color = '#fff';
    transformControls.attach(obj);

    const rPct = Math.round((obj.userData.ref !== undefined ? obj.userData.ref : 0.85) * 100);
    const aPct = Math.round((obj.userData.abs !== undefined ? obj.userData.abs : 0.15) * 100);
    const tPct = Math.max(0, 100 - rPct - aPct);

    body.innerHTML = `
      <div style="font-size:12px; font-weight:700; color:#fda4af;">${obj.userData.name}</div>
      <div class="coord-grid">
        <div class="coord-item"><span>X 좌표 (m)</span><input type="number" id="coord-x" step="0.1" value="${obj.position.x.toFixed(2)}" /></div>
        <div class="coord-item"><span>Y 좌표 (m)</span><input type="number" id="coord-y" step="0.1" value="${obj.position.y.toFixed(2)}" /></div>
        <div class="coord-item"><span>Z 좌표 (m)</span><input type="number" id="coord-z" step="0.1" value="${obj.position.z.toFixed(2)}" /></div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>가로 길이 (X)</span><span class="unit-label">m</span></div>
        <div class="input-pair">
          <input type="range" id="inp-o-w" min="0.2" max="4.0" step="0.1" value="${obj.scale.x}" />
          <input type="number" id="num-o-w" min="0.1" max="10.0" step="0.1" value="${obj.scale.x}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>높이 (Y)</span><span class="unit-label">m</span></div>
        <div class="input-pair">
          <input type="range" id="inp-o-h" min="0.2" max="3.0" step="0.1" value="${obj.scale.y}" />
          <input type="number" id="num-o-h" min="0.1" max="10.0" step="0.1" value="${obj.scale.y}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>세로 깊이 (Z)</span><span class="unit-label">m</span></div>
        <div class="input-pair">
          <input type="range" id="inp-o-d" min="0.2" max="4.0" step="0.1" value="${obj.scale.z}" />
          <input type="number" id="num-o-d" min="0.1" max="10.0" step="0.1" value="${obj.scale.z}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>장애물 반사율 (R)</span><span class="unit-label">%</span></div>
        <div class="input-pair">
          <input type="range" id="inp-o-ref" min="0" max="100" step="1" value="${rPct}" />
          <input type="number" id="num-o-ref" min="0" max="100" step="1" value="${rPct}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>장애물 흡수율 (A)</span><span class="unit-label">%</span></div>
        <div class="input-pair">
          <input type="range" id="inp-o-abs" min="0" max="100" step="1" value="${aPct}" />
          <input type="number" id="num-o-abs" min="0" max="100" step="1" value="${aPct}" />
        </div>
      </div>
      <div style="font-size:11px; color:#94a3b8; display:flex; justify-content:space-between; background:#0f172a; padding:4px 8px; border-radius:4px;">
        <span>장애물 투과율 T = 100% - R - A :</span>
        <strong id="insp-o-trans" style="color:#fda4af;">${tPct}%</strong>
      </div>
      <button class="danger" id="btn-del-obs" style="margin-top:4px;">이 장애물 삭제 (Delete)</button>
    `;

    bindCoordInputs(obj);
    bindSliderAndNumber('inp-o-w', 'num-o-w', (val) => { if (val > 0.05) obj.scale.x = val; });
    bindSliderAndNumber('inp-o-h', 'num-o-h', (val) => { if (val > 0.05) obj.scale.y = val; });
    bindSliderAndNumber('inp-o-d', 'num-o-d', (val) => { if (val > 0.05) obj.scale.z = val; });

    const syncObsRAT = (changed, val) => {
      let r = Math.round(obj.userData.ref * 100);
      let a = Math.round(obj.userData.abs * 100);
      if (changed === 'r') {
        r = THREE.MathUtils.clamp(Math.round(val), 0, 100);
        if (r + a > 100) a = 100 - r;
      } else {
        a = THREE.MathUtils.clamp(Math.round(val), 0, 100);
        if (r + a > 100) r = 100 - a;
      }
      obj.userData.ref = r / 100;
      obj.userData.abs = a / 100;
      document.getElementById('inp-o-ref').value = r;
      document.getElementById('num-o-ref').value = r;
      document.getElementById('inp-o-abs').value = a;
      document.getElementById('num-o-abs').value = a;
      document.getElementById('insp-o-trans').textContent = `${100 - r - a}%`;
    };

    bindSliderAndNumber('inp-o-ref', 'num-o-ref', (val) => syncObsRAT('r', val));
    bindSliderAndNumber('inp-o-abs', 'num-o-abs', (val) => syncObsRAT('a', val));

    document.getElementById('btn-del-obs').addEventListener('click', () => {
      roomMgr.removeObstacle(obj);
      deselectObject();
    });

  } else if (obj.userData.type === 'speaker') {
    typeBadge.textContent = '음원';
    typeBadge.style.background = '#0284c7';
    typeBadge.style.color = '#fff';
    transformControls.attach(obj);

    const initLambda = (PhysicsEngine.SPEED_OF_SOUND / obj.userData.freq).toFixed(3);

    body.innerHTML = `
      <div style="font-size:12px; font-weight:700; color:${obj.userData.colorHex || '#38bdf8'};">${obj.userData.name}</div>
      <div class="coord-grid">
        <div class="coord-item"><span>X 좌표 (m)</span><input type="number" id="coord-x" step="0.1" value="${obj.position.x.toFixed(2)}" /></div>
        <div class="coord-item"><span>Y 좌표 (m)</span><input type="number" id="coord-y" step="0.1" value="${obj.position.y.toFixed(2)}" /></div>
        <div class="coord-item"><span>Z 좌표 (m)</span><input type="number" id="coord-z" step="0.1" value="${obj.position.z.toFixed(2)}" /></div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>개별 진동수 (f)</span><span class="unit-label">Hz</span></div>
        <div class="input-pair">
          <input type="range" id="inp-s-freq" min="60" max="450" step="1" value="${obj.userData.freq}" />
          <input type="number" id="num-s-freq" min="20" max="1000" step="1" value="${obj.userData.freq}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>개별 파장 (λ = v / f 연동)</span><span class="unit-label">m</span></div>
        <div class="input-pair">
          <input type="range" id="inp-s-lam" min="0.76" max="5.72" step="0.01" value="${initLambda}" />
          <input type="number" id="num-s-lam" min="0.34" max="17.15" step="0.01" value="${initLambda}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>초기 위상 (φ₀)</span><span class="unit-label">°</span></div>
        <div class="input-pair">
          <input type="range" id="inp-s-phase" min="0" max="360" step="5" value="${obj.userData.phase}" />
          <input type="number" id="num-s-phase" min="0" max="360" step="1" value="${obj.userData.phase}" />
        </div>
      </div>
      <div class="control-row">
        <div class="control-header"><span>음원 진폭 / 세기 (A)</span><span class="unit-label">배</span></div>
        <div class="input-pair">
          <input type="range" id="inp-s-amp" min="0.1" max="2.5" step="0.1" value="${obj.userData.amp}" />
          <input type="number" id="num-s-amp" min="0.0" max="5.0" step="0.1" value="${obj.userData.amp}" />
        </div>
      </div>
      <button class="danger" id="btn-del-spk" style="margin-top:4px;">이 음원 삭제 (Delete)</button>
    `;

    bindCoordInputs(obj);

    const syncFreqAndLambda = (newFreq) => {
      if (newFreq <= 1) return;
      obj.userData.freq = newFreq;
      const lam = Number((PhysicsEngine.SPEED_OF_SOUND / newFreq).toFixed(3));
      document.getElementById('inp-s-freq').value = newFreq;
      document.getElementById('num-s-freq').value = newFreq;
      document.getElementById('inp-s-lam').value = lam;
      document.getElementById('num-s-lam').value = lam;
    };

    bindSliderAndNumber('inp-s-freq', 'num-s-freq', (val) => syncFreqAndLambda(val));
    bindSliderAndNumber('inp-s-lam', 'num-s-lam', (val) => {
      if (val > 0.05) syncFreqAndLambda(Number((PhysicsEngine.SPEED_OF_SOUND / val).toFixed(1)));
    });
    bindSliderAndNumber('inp-s-phase', 'num-s-phase', (val) => { obj.userData.phase = val; });
    bindSliderAndNumber('inp-s-amp', 'num-s-amp', (val) => { if (val >= 0) obj.userData.amp = val; });

    document.getElementById('btn-del-spk').addEventListener('click', () => {
      roomMgr.removeSpeaker(obj);
      deselectObject();
    });

  } else {
    typeBadge.textContent = '마이크';
    typeBadge.style.background = '#059669';
    typeBadge.style.color = '#fff';
    transformControls.attach(obj);

    body.innerHTML = `
      <div style="font-size:12px; font-weight:700; color:#34d399;">${obj.userData.name}</div>
      <div class="coord-grid">
        <div class="coord-item"><span>X 좌표 (m)</span><input type="number" id="coord-x" step="0.1" value="${obj.position.x.toFixed(2)}" /></div>
        <div class="coord-item"><span>Y 좌표 (m)</span><input type="number" id="coord-y" step="0.1" value="${obj.position.y.toFixed(2)}" /></div>
        <div class="coord-item"><span>Z 좌표 (m)</span><input type="number" id="coord-z" step="0.1" value="${obj.position.z.toFixed(2)}" /></div>
      </div>
      <div style="font-size:11.5px; color:#cbd5e1; margin-top:4px; line-height:1.45;">
        좌측 하단 수식 패널에서 이 마이크 좌표 기준의 파장, 순간 음압 중첩식, 실효 음압(RMS) 대입 과정을 실시간으로 확인할 수 있습니다.
      </div>
    `;
    bindCoordInputs(obj);
  }

  roomMgr.rebuildRoomGeometry(selectedObject);
}

function deselectObject() {
  selectedObject = null;
  transformControls.detach();
  document.getElementById('insp-type').textContent = '미선택';
  document.getElementById('insp-type').style.background = '#334155';
  document.getElementById('inspector-body').innerHTML =
    `<div class="inspector-empty">3D 화면에서 마이크, 음원, 장애물 또는 벽면을 클릭하세요.<br/>(음원을 클릭하면 진동수·파장·위상·진폭·좌표를 개별 제어합니다)</div>`;
  roomMgr.rebuildRoomGeometry(null);
}

// Raycaster 클릭 선택
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
let pointerDownPos = { x: 0, y: 0 };

renderer.domElement.addEventListener('pointerdown', (e) => {
  pointerDownPos = { x: e.clientX, y: e.clientY };
});

renderer.domElement.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 4) return;
  if (transformControls.dragging) return;

  const rect = renderer.domElement.getBoundingClientRect();
  mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

  raycaster.setFromCamera(mouse, camera);
  const hits = raycaster.intersectObjects([...roomMgr.selectableObjects, ...roomMgr.wallMeshes], false);
  if (hits.length > 0) {
    selectObject(hits[0].object);
  } else {
    deselectObject();
  }
});

window.addEventListener('keydown', (e) => {
  if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedObject) {
    if (selectedObject.userData.type === 'obstacle') {
      roomMgr.removeObstacle(selectedObject);
      deselectObject();
    } else if (selectedObject.userData.type === 'speaker') {
      roomMgr.removeSpeaker(selectedObject);
      deselectObject();
    }
  }
});

// ==========================================
// 좌측 실시간 수식 대입 패널 렌더링 (50ms 주기 갱신)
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
  const r1 = Math.max(0.35, mp.distanceTo(s1.position));
  const a1 = s1.userData.amp !== undefined ? s1.userData.amp : 1.0;
  const att1 = a1 / r1;

  // ① 파장 및 파수 관계식
  const c1 = `
    <div class="formula-card">
      <div class="f-label">① 파장 및 파수 관계식 (음원 #1 기준)</div>
      <div class="f-sym">λ = v / f , &nbsp;&nbsp; k = 2π / λ</div>
      <div class="f-sub">
        λ = 343.0 / ${f1.toFixed(0)} = <strong>${lam1.toFixed(2)} m</strong>, &nbsp;
        k = 2π / ${lam1.toFixed(2)} = <strong>${k1.toFixed(2)} rad/m</strong>
      </div>
    </div>
  `;

  // ② 3D 구면파 거리 감쇠 공식 (1/r)
  const c2 = `
    <div class="formula-card">
      <div class="f-label">② 3차원 구면파 거리 감쇠 법칙 (1/r 감쇠)</div>
      <div class="f-sym">P_amp(r) = A₀ / r</div>
      <div class="f-sub">
        P_amp(${r1.toFixed(2)} m) = ${a1.toFixed(2)} / ${r1.toFixed(2)} = <strong>${att1.toFixed(3)} Pa</strong>
      </div>
    </div>
  `;

  // ③ 3D FDTD 파동 방정식 (매질 복원력 및 공기 감쇠)
  const c3 = `
    <div class="formula-card">
      <div class="f-label">③ 3차원 파동 방정식 (FDTD 격자 전파 & 고립계 감쇠)</div>
      <div class="f-sym">∂²P/∂t² = v²(∂²P/∂x² + ∂²P/∂y² + ∂²P/∂z²) - γ(∂P/∂t)</div>
      <div class="f-sub">
        v = 343.0 m/s, &nbsp; γ = ${state.damping.toFixed(1)}% &nbsp;→&nbsp; 마이크 순간 음압 P(t) = <strong>${micInstP >= 0 ? '+' : ''}${micInstP.toFixed(3)} Pa</strong>
      </div>
    </div>
  `;

  // ④ 경로차 및 실효 음압(RMS) & 간섭 판정
  let c4 = '';
  if (speakers.length >= 2) {
    const s2 = speakers[1];
    const r2 = Math.max(0.35, mp.distanceTo(s2.position));
    const deltaR = Math.abs(r1 - r2);
    const ratioLam = deltaR / lam1;

    if (micRmsP < 0.18) {
      badgeEl.textContent = '🔇 상쇄 간섭 (마디)';
      badgeEl.style.background = '#1d4ed8';
      badgeEl.style.color = '#fff';
    } else if (micRmsP > 0.65) {
      badgeEl.textContent = '🔊 보강 간섭 (배)';
      badgeEl.style.background = '#dc2626';
      badgeEl.style.color = '#fff';
    } else {
      badgeEl.textContent = '〰️ 다중 반사·간섭 중';
      badgeEl.style.background = '#0f766e';
      badgeEl.style.color = '#fff';
    }

    c4 = `
      <div class="formula-card">
        <div class="f-label">④ 경로차(Δr) 및 실효 음압(RMS) 간섭 판정</div>
        <div class="f-sym">Δr = |r₁ - r₂|, &nbsp;&nbsp; P_rms = √( ⟨P(t)²⟩ )</div>
        <div class="f-sub">
          Δr = |${r1.toFixed(2)} - ${r2.toFixed(2)}| = <strong>${deltaR.toFixed(2)} m (${ratioLam.toFixed(2)}λ)</strong> &nbsp;|&nbsp;
          P_rms = <strong>${micRmsP.toFixed(3)} Pa</strong>
        </div>
      </div>
    `;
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

  // ⑤ 경계면 반사율(R)·흡수율(A)·투과율(T) 에너지 보존 공식
  const rPct = Math.round(avgWallRef * 100);
  const aPct = Math.round(avgWallAbs * 100);
  const tPct = Math.max(0, 100 - rPct - aPct);
  const c5 = `
    <div class="formula-card">
      <div class="f-label">⑤ 경계면 에너지 보존 (반사율 R + 흡수율 A + 투과율 T = 100%)</div>
      <div class="f-sym">R + A + T = 1 , &nbsp;&nbsp; T = max(0, 1 - R - A)</div>
      <div class="f-sub">
        평균 벽면: R = <strong>${rPct}%</strong>, &nbsp; A = <strong>${aPct}%</strong>, &nbsp; T = <strong>${tPct}%</strong>
      </div>
    </div>
  `;

  // ⑥ 종파 매질 입자 변위 공식 (음압 기울기 -∇P)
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

// ==========================================
// 실시간 물리 프레임 업데이트 (비직교 벽면 경계 조건 포함)
// ==========================================
let simAccumulator = 0;
const FIXED_SIM_DT = 1 / 120;
function updatePhysicsFrame(now, scaledDt) {
  const fdtd = PhysicsEngine.fdtd;
  fdtd.updateObstacleMask(roomMgr.basePositions, roomMgr.obstacles);

  const wallProps = {};
  let refSum = 0, absSum = 0;
  roomMgr.wallDefs.forEach(w => {
    wallProps[w.id] = { ref: w.ref, abs: w.abs };
    refSum += w.ref;
    absSum += w.abs;
  });
  const avgWallRef = refSum / roomMgr.wallDefs.length;
  const avgWallAbs = absSum / roomMgr.wallDefs.length;

  // 시간 배속(state.speed)에 정확히 비례하여 고정 간격 물리 스텝 진행 -> 배속 변경 시에도 진폭(색깔) 불변
  simAccumulator = Math.min(simAccumulator + scaledDt, FIXED_SIM_DT * 6);
  while (simAccumulator >= FIXED_SIM_DT) {
    state.time += FIXED_SIM_DT;
    simAccumulator -= FIXED_SIM_DT;
    fdtd.step(roomMgr.speakers, roomMgr.basePositions, wallProps, state.damping, state.time);
  }

  const nx = fdtd.nx, ny = fdtd.ny, nz = fdtd.nz;
  const strideX = ny * nz;
  const strideY = nz;
  const pC = fdtd.pCurr;
  const rmsArr = fdtd.rmsVal;

  // 마이크 가장 가까운 셀의 순간 음압 및 RMS 추출
  const micIdx = fdtd.findNearestCell(roomMgr.micMesh.position, roomMgr.basePositions);
  const micInstP = pC ? pC[micIdx] : 0;
  const micRmsP = rmsArr ? rmsArr[micIdx] : 0;
  document.getElementById('target-rms').textContent = `${micRmsP.toFixed(3)} Pa`;

  const posAttr = roomMgr.pointGeo.attributes.position;
  const colAttr = roomMgr.pointGeo.attributes.color;
  let micDispMag = 0;

  for (let ix = 0; ix < nx; ix++) {
    const offX = ix * strideX;
    for (let iy = 0; iy < ny; iy++) {
      const offXY = offX + iy * strideY;
      for (let iz = 0; iz < nz; iz++) {
        const i = offXY + iz;
        const bx = roomMgr.basePositions[i * 3];
        const by = roomMgr.basePositions[i * 3 + 1];
        const bz = roomMgr.basePositions[i * 3 + 2];

        const instP = pC[i];

        // 3D 음압 기울기(-∇P)로 실제 종파 입자 진동 방향과 변위 계산 (경계면에서는 자동 0으로 고정단 처리)
        const gx = (ix > 0 && ix < nx - 1) ? (pC[i - strideX] - pC[i + strideX]) * 0.5 : 0;
        const gy = (iy > 0 && iy < ny - 1) ? (pC[i - strideY] - pC[i + strideY]) * 0.5 : 0;
        const gz = (iz > 0 && iz < nz - 1) ? (pC[i - 1]       - pC[i + 1])       * 0.5 : 0;

        let dispX = gx * 0.085;
        let dispY = gy * 0.085;
        let dispZ = gz * 0.085;

        const mag = Math.hypot(dispX, dispY, dispZ);
        if (mag > 0.13) {
          const sc = 0.13 / mag;
          dispX *= sc; dispY *= sc; dispZ *= sc;
        }
        if (i === micIdx) micDispMag = Math.hypot(dispX, dispY, dispZ);

        posAttr.setXYZ(i, bx + dispX, by + dispY, bz + dispZ);

        const normP = Math.max(-1, Math.min(1, instP / 0.75));
        if (normP >= 0) {
          colAttr.setXYZ(i, 0.12 + 0.88 * normP, 0.16 + 0.06 * normP, 0.24 - 0.04 * normP);
        } else {
          const neg = -normP;
          colAttr.setXYZ(i, 0.12 + 0.03 * neg, 0.16 + 0.29 * neg, 0.24 + 0.76 * neg);
        }
      }
    }
  }

  posAttr.needsUpdate = true;
  colAttr.needsUpdate = true;

  updateFormulaHUD(now, micInstP, micRmsP, micDispMag, avgWallRef, avgWallAbs);
}

// ==========================================
// 자동 최적화 알고리즘 (개별 음원 파라미터 연동)
// ==========================================
function runOptimization(mode) {
  const statusEl = document.getElementById('opt-status');
  if (roomMgr.speakers.length < 2) {
    statusEl.innerHTML = `<span style="color:#f87171;">최소 2개 이상의 음원을 먼저 추가해주세요!</span>`;
    return;
  }

  statusEl.innerHTML = `<span style="color:#38bdf8;">최적의 음원 위치 및 위상차 탐색 중...</span>`;

  setTimeout(() => {
    const wallPlanes = PhysicsEngine.buildWallPlanes(roomMgr.roomCorners, roomMgr.wallDefs);
    const mp = roomMgr.micMesh.position;
    const obsBoxes = roomMgr.obstacles.map(o => ({
      minX: o.position.x - o.scale.x / 2, maxX: o.position.x + o.scale.x / 2,
      minY: o.position.y - o.scale.y / 2, maxY: o.position.y + o.scale.y / 2,
      minZ: o.position.z - o.scale.z / 2, maxZ: o.position.z + o.scale.z / 2,
      ref: o.userData.ref
    }));

    const roomBox = new THREE.Box3().setFromPoints(roomMgr.roomCorners);
    const minX = roomBox.min.x + 0.4, maxX = roomBox.max.x - 0.4;
    const minY = roomBox.min.y + 0.4, maxY = roomBox.max.y - 0.4;
    const minZ = roomBox.min.z + 0.4, maxZ = roomBox.max.z - 0.4;

    const s1 = roomMgr.speakers[0];
    const s2 = roomMgr.speakers[1];

    let bestScore = mode === 'boost' ? -Infinity : Infinity;
    let bestS1 = s1.position.clone();
    let bestS2 = s2.position.clone();
    let bestPhase = s2.userData.phase;

    for (let iter = 0; iter < 320; iter++) {
      if (iter < 220) {
        s1.position.set(
          minX + Math.random() * (maxX - minX),
          minY + Math.random() * (maxY - minY),
          minZ + Math.random() * (maxZ - minZ)
        );
        s2.position.set(
          minX + Math.random() * (maxX - minX),
          minY + Math.random() * (maxY - minY),
          minZ + Math.random() * (maxZ - minZ)
        );
        s2.userData.phase = Math.floor(Math.random() * 24) * 15;
      } else {
        s1.position.set(
          THREE.MathUtils.clamp(bestS1.x + (Math.random() - 0.5) * 0.6, minX, maxX),
          THREE.MathUtils.clamp(bestS1.y + (Math.random() - 0.5) * 0.4, minY, maxY),
          THREE.MathUtils.clamp(bestS1.z + (Math.random() - 0.5) * 0.6, minZ, maxZ)
        );
        s2.position.set(
          THREE.MathUtils.clamp(bestS2.x + (Math.random() - 0.5) * 0.6, minX, maxX),
          THREE.MathUtils.clamp(bestS2.y + (Math.random() - 0.5) * 0.4, minY, maxY),
          THREE.MathUtils.clamp(bestS2.z + (Math.random() - 0.5) * 0.6, minZ, maxZ)
        );
        s2.userData.phase = (bestPhase + (Math.floor(Math.random() * 5) - 2) * 15 + 360) % 360;
      }

      const rms = PhysicsEngine.evaluateAnalyticalRMS(
        mp.x, mp.y, mp.z, roomMgr.speakers, roomMgr.obstacles
      );

      if ((mode === 'boost' && rms > bestScore) || (mode === 'cancel' && rms < bestScore)) {
        bestScore = rms;
        bestS1.copy(s1.position);
        bestS2.copy(s2.position);
        bestPhase = s2.userData.phase;
      }
    }

    s1.position.copy(bestS1);
    s2.position.copy(bestS2);
    s2.userData.phase = bestPhase;
    if (selectedObject === s1 || selectedObject === s2) selectObject(selectedObject);

    const label = mode === 'boost' ? '보강 간섭 최대화' : '상쇄 간섭(무음) 최적화';
    statusEl.innerHTML = `<strong style="color:#34d399;">[${label} 완료]</strong> 마이크 실효 음압: <strong>${bestScore.toFixed(3)} Pa</strong> (음원 #2 위상 ${bestPhase}°)`;
  }, 30);
}

// ==========================================
// 기본 UI 이벤트 연결
// ==========================================
bindSliderAndNumber('slider-global-ref', 'num-global-ref', (val) => {
  const ref = THREE.MathUtils.clamp(val, 0, 99) / 100;
  roomMgr.wallDefs.forEach(w => w.ref = ref);
  if (selectedObject && selectedObject.userData.type === 'wall') selectObject(selectedObject);
  else roomMgr.rebuildRoomGeometry(null);
});
bindSliderAndNumber('slider-speed', 'num-speed', (val) => {
  state.speed = Math.max(0, val);
});
bindSliderAndNumber('slider-damping', 'num-damping', (val) => {
  state.damping = THREE.MathUtils.clamp(val, 0, 20);
});

document.getElementById('btn-add-spk').addEventListener('click', () => {
  const spk = roomMgr.addSpeaker();
  selectObject(spk);
});
document.getElementById('btn-add-obs').addEventListener('click', () => {
  const obs = roomMgr.addObstacle();
  selectObject(obs);
});
document.getElementById('btn-reset-room').addEventListener('click', () => {
  while (roomMgr.obstacles.length > 0) roomMgr.removeObstacle(roomMgr.obstacles[0]);
  while (roomMgr.speakers.length > 0) roomMgr.removeSpeaker(roomMgr.speakers[0]);
  roomMgr.spkCounter = 1;
  roomMgr.obsCounter = 1;
  roomMgr.micMesh.position.set(0.0, 1.4, 0.0);
  deselectObject();
  roomMgr.initDefaultRoom(null);
});

document.getElementById('btn-opt-boost').addEventListener('click', () => runOptimization('boost'));
document.getElementById('btn-opt-cancel').addEventListener('click', () => runOptimization('cancel'));

window.addEventListener('resize', () => {
  camera.aspect = container.clientWidth / container.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(container.clientWidth, container.clientHeight);
});

// 실행 시작
roomMgr.initDefaultRoom(null);
const clock = new THREE.Clock();
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  orbit.update();
  updatePhysicsFrame(now || performance.now(), dt * state.speed);
  renderer.render(scene, camera);
}
animate(performance.now());