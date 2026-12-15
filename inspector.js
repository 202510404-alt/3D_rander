// ==========================================
// inspector.js : 3D 오브젝트 클릭 선택, TransformControls 연동, 인스펙터 UI 제어
// ==========================================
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

function bindCoordInputs(obj) {
  ['x', 'y', 'z'].forEach((axis) => {
    const el = document.getElementById(`coord-${axis}`);
    if (!el) return;
    el.addEventListener('input', () => {
      const val = Number(el.value);
      if (!Number.isNaN(val)) obj.position[axis] = val;
    });
  });
}

function initInspectorEvents() {
  transformControls.addEventListener('objectChange', () => {
    if (!selectedObject) return;
    if (selectedObject.userData.type === 'wall') {
      const delta = new THREE.Vector3().subVectors(wallProxy.position, lastWallProxyPos);
      selectedObject.userData.wallDef.idx.forEach((idx) => {
        roomMgr.roomCorners[idx].add(delta);
      });
      lastWallProxyPos.copy(wallProxy.position);
      roomMgr.rebuildRoomGeometry(selectedObject);
    } else {
      ['x', 'y', 'z'].forEach((axis) => {
        const el = document.getElementById(`coord-${axis}`);
        if (el) el.value = selectedObject.position[axis].toFixed(2);
      });
    }
  });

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
    wDef.idx.forEach((i) => center.add(roomMgr.roomCorners[i]));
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
      wDef.idx.forEach((i) => c.add(roomMgr.roomCorners[i]));
      c.multiplyScalar(0.25);

      const ratioW = newSW / wDef.scaleW;
      const ratioH = newSH / wDef.scaleH;
      const p0 = roomMgr.roomCorners[wDef.idx[0]];
      const p1 = roomMgr.roomCorners[wDef.idx[1]];
      const p3 = roomMgr.roomCorners[wDef.idx[3]];
      const axisW = new THREE.Vector3().subVectors(p1, p0).normalize();
      const axisH = new THREE.Vector3().subVectors(p3, p0).normalize();

      wDef.idx.forEach((idx) => {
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
}

window.addEventListener('DOMContentLoaded', initInspectorEvents);