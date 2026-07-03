/* =========================================================================
   PROJECT: ECHO  —  3D Horror Adventure
   Vanilla JS + Three.js (r128, global THREE)
   ========================================================================= */

(function(){
'use strict';

/* ---------------------------------------------------------------------- */
/*  GLOBAL STATE                                                          */
/* ---------------------------------------------------------------------- */
const Game = {
  state: 'menu',           // menu | playing | paused | gameover | victory
  clock: null,
  scene: null, camera: null, renderer: null,
  colliders: [],            // {minX,maxX,minZ,maxZ,disabled}
  interactables: [],        // meshes with userData.interact
  rooms: [], roomsByName: {},
  levelBounds: null,
  roomLights: [],
  emergencyLights: [],
  doors: [],
  enemy: null,
  player: {
    pos: new (window.THREE?THREE.Vector3:Object)(),
  },
  keysDown: {},
  yaw: 0, pitch: 0,
  health: 100, stamina: 100,
  hasKeyA: false, hasKeyB: false,
  powerRestored: false, doorUnlocked: false, elevatorRepaired: false,
  enemySpawned: false,
  flashlightOn: true,
  lastDamageTime: -999,
  lastHitTime: -999,
  velocity: null,
  vertVel: 0, grounded: true,
  distanceWalked: 0,
  dialogueQueue: [],
  dialogueBusy: false,
  settings: { sensitivity: 4, volume: 60, fog: true },
  spawnPoint: null,
  raycaster: null,
  targetInteractable: null,
  lastLoreTime: 0,
  won:false,
};

let THREE_READY = (typeof THREE !== 'undefined');

/* ---------------------------------------------------------------------- */
/*  DOM SHORTCUTS                                                         */
/* ---------------------------------------------------------------------- */
const $ = id => document.getElementById(id);
const el = {
  loading: $('loadingScreen'), loaderText: $('loaderText'),
  hud: $('hud'), vignette: $('vignette'), damageFlash: $('damageFlash'),
  interactionPrompt: $('interactionPrompt'),
  dialogueBox: $('dialogueBox'), dialogueSpeaker: $('dialogueSpeaker'), dialogueText: $('dialogueText'),
  objectiveText: $('objectiveText'),
  healthFill: $('healthFill'), staminaFill: $('staminaFill'),
  inventoryBar: $('inventoryBar'),
  flashlightIndicator: $('flashlightIndicator'), flState: $('flState'),
  toastContainer: $('toastContainer'),
  clickHint: $('clickToPlayHint'),
  mainMenu: $('mainMenu'), settingsMenu: $('settingsMenu'), howToMenu: $('howToMenu'),
  pauseMenu: $('pauseMenu'), gameOverScreen: $('gameOverScreen'), victoryScreen: $('victoryScreen'),
  btnNewGame: $('btnNewGame'), btnContinue: $('btnContinue'), btnSettingsMain: $('btnSettingsMain'), btnHowTo: $('btnHowTo'),
  sensSlider: $('sensSlider'), volSlider: $('volSlider'), fogToggle: $('fogToggle'), btnSettingsBack: $('btnSettingsBack'),
  btnHowToBack: $('btnHowToBack'),
  btnResume: $('btnResume'), btnSaveGame: $('btnSaveGame'), btnSettingsPause: $('btnSettingsPause'), btnQuitMenu: $('btnQuitMenu'),
  btnRetry: $('btnRetry'), btnGameOverMenu: $('btnGameOverMenu'),
  btnVictoryMenu: $('btnVictoryMenu'),
  canvas: $('gameCanvas'),
};
let settingsReturnTo = 'main'; // 'main' | 'pause'

/* ---------------------------------------------------------------------- */
/*  AUDIO ENGINE (procedural, no external files)                          */
/* ---------------------------------------------------------------------- */
const Audio_ = {
  ctx: null, master: null, ambienceNodes: [],
  started: false,
  init(){
    if(this.started) return;
    try{
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = Game.settings.volume/100;
      this.master.connect(this.ctx.destination);
      this.started = true;
      this.startAmbience();
    }catch(e){ /* audio unsupported - fail silently */ }
  },
  setVolume(v){ if(this.master) this.master.gain.value = v/100; },
  resume(){ if(this.ctx && this.ctx.state==='suspended') this.ctx.resume(); },

  noiseBuffer(duration){
    const ctx = this.ctx;
    const size = Math.max(1, Math.floor(ctx.sampleRate*duration));
    const buf = ctx.createBuffer(1, size, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for(let i=0;i<size;i++) data[i] = (Math.random()*2-1);
    return buf;
  },

  playNoiseBurst(duration, filterFreq, gainVal, type='bandpass'){
    if(!this.ctx) return;
    const ctx=this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer(duration);
    const filt = ctx.createBiquadFilter();
    filt.type = type; filt.frequency.value = filterFreq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainVal, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime+duration);
    src.connect(filt); filt.connect(g); g.connect(this.master);
    src.start(); src.stop(ctx.currentTime+duration+0.02);
  },

  playTone(freq, duration, type='sine', gainVal=0.15, slideTo=null){
    if(!this.ctx) return;
    const ctx=this.ctx;
    const osc = ctx.createOscillator();
    osc.type = type; osc.frequency.setValueAtTime(freq, ctx.currentTime);
    if(slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime+duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainVal, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime+duration);
    osc.connect(g); g.connect(this.master);
    osc.start(); osc.stop(ctx.currentTime+duration+0.02);
  },

  startAmbience(){
    const ctx = this.ctx;
    // low drone
    [55,58,110].forEach((f,i)=>{
      const osc = ctx.createOscillator();
      osc.type = i===2?'triangle':'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = i===2?0.015:0.035;
      const filt = ctx.createBiquadFilter();
      filt.type='lowpass'; filt.frequency.value = 300;
      osc.connect(filt); filt.connect(g); g.connect(this.master);
      osc.start();
      this.ambienceNodes.push(osc);
    });
    // slow random creaks
    const scheduleCreak = ()=>{
      const delay = 6000 + Math.random()*14000;
      setTimeout(()=>{
        if(Game.state==='playing'){
          this.playNoiseBurst(0.9+Math.random()*0.8, 200+Math.random()*400, 0.05,'bandpass');
        }
        scheduleCreak();
      }, delay);
    };
    scheduleCreak();
  },

  footstep(sprint){
    this.playNoiseBurst(0.09, sprint?260:180 + Math.random()*80, sprint?0.10:0.07,'bandpass');
  },
  doorSound(){
    if(!this.ctx) return;
    const ctx=this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer(1.1);
    const filt = ctx.createBiquadFilter();
    filt.type='lowpass'; filt.frequency.setValueAtTime(150,ctx.currentTime);
    filt.frequency.exponentialRampToValueAtTime(900, ctx.currentTime+1.0);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.12, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime+1.1);
    src.connect(filt); filt.connect(g); g.connect(this.master);
    src.start();
  },
  deniedSound(){ this.playTone(180,0.2,'square',0.08,120); },
  pickupSound(){ this.playTone(440,0.12,'sine',0.12,880); },
  switchSound(){ this.playTone(220,0.3,'sawtooth',0.1,340); },
  stinger(){
    this.playTone(90,0.6,'sawtooth',0.18,55);
    this.playNoiseBurst(0.5, 900, 0.09,'highpass');
  },
  hitSound(){ this.playNoiseBurst(0.25, 400, 0.2,'bandpass'); this.playTone(80,0.3,'square',0.15,40); },
  heartbeat(){ this.playTone(60,0.18,'sine',0.14,45); },
};

/* ---------------------------------------------------------------------- */
/*  TEXTURES (procedural canvas noise)                                    */
/* ---------------------------------------------------------------------- */
function makeNoiseTexture(size, base, variance, repeatX, repeatY){
  const cnv = document.createElement('canvas'); cnv.width=cnv.height=size;
  const ctx = cnv.getContext('2d');
  const img = ctx.createImageData(size,size);
  for(let i=0;i<img.data.length;i+=4){
    const n = (Math.random()-0.5)*variance;
    img.data[i]   = Math.min(255,Math.max(0, base[0]+n));
    img.data[i+1] = Math.min(255,Math.max(0, base[1]+n));
    img.data[i+2] = Math.min(255,Math.max(0, base[2]+n));
    img.data[i+3] = 255;
  }
  ctx.putImageData(img,0,0);
  const tex = new THREE.CanvasTexture(cnv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  return tex;
}

/* ---------------------------------------------------------------------- */
/*  LEVEL GEOMETRY HELPERS                                                */
/* ---------------------------------------------------------------------- */
const WALL_H = 4.2, WALL_T = 0.4, CORR_W = 4, CORR_L = 10;
let wallMat, floorMat, ceilMat, doorMat, doorLockMat, propMat, glowMat;

function addCollider(minX,maxX,minZ,maxZ){
  const c = {minX,maxX,minZ,maxZ,disabled:false};
  Game.colliders.push(c);
  return c;
}

function addWallBoxX(cx, cz, lenX, thickness, height, mat){
  const geo = new THREE.BoxGeometry(lenX, height, thickness);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(cx, height/2, cz);
  mesh.castShadow = false; mesh.receiveShadow = true;
  Game.scene.add(mesh);
  addCollider(cx-lenX/2-0.15, cx+lenX/2+0.15, cz-thickness/2-0.15, cz+thickness/2+0.15);
  return mesh;
}
function addWallBoxZ(cx, cz, lenZ, thickness, height, mat){
  const geo = new THREE.BoxGeometry(thickness, height, lenZ);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(cx, height/2, cz);
  mesh.receiveShadow = true;
  Game.scene.add(mesh);
  addCollider(cx-thickness/2-0.15, cx+thickness/2+0.15, cz-lenZ/2-0.15, cz+lenZ/2+0.15);
  return mesh;
}
function addWallZWithGap(x, zCenter, totalLenZ, gap, thickness, height, mat){
  const half = totalLenZ/2;
  const zStart = zCenter-half, zEnd = zCenter+half;
  const gapHalf = gap/2;
  const seg1Len = (zCenter-gapHalf) - zStart;
  if(seg1Len>0.05) addWallBoxZ(x, zStart+seg1Len/2, seg1Len, thickness, height, mat);
  const seg2Len = zEnd - (zCenter+gapHalf);
  if(seg2Len>0.05) addWallBoxZ(x, zEnd-seg2Len/2, seg2Len, thickness, height, mat);
}

function addProp(cx, cz, sizeX, sizeY, sizeZ, color, collide=true){
  const geo = new THREE.BoxGeometry(sizeX, sizeY, sizeZ);
  const mat = new THREE.MeshStandardMaterial({color, roughness:0.85, metalness:0.15});
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(cx, sizeY/2, cz);
  mesh.castShadow = true; mesh.receiveShadow = true;
  Game.scene.add(mesh);
  if(collide) addCollider(cx-sizeX/2, cx+sizeX/2, cz-sizeZ/2, cz+sizeZ/2);
  return mesh;
}

function addRoomLight(cx, cz, color, intensity, dist){
  const light = new THREE.PointLight(color, intensity, dist, 2);
  light.position.set(cx, WALL_H-0.5, cz);
  Game.scene.add(light);
  // fixture glow
  const fixture = new THREE.Mesh(new THREE.BoxGeometry(1.2,0.12,1.2), glowMat);
  fixture.position.set(cx, WALL_H-0.15, cz);
  Game.scene.add(fixture);
  Game.roomLights.push({light, base:intensity, seed:Math.random()*100, fixture});
  return light;
}

function addEmergencyLight(cx, cz){
  const light = new THREE.PointLight(0xff2200, 0.35, 9, 2);
  light.position.set(cx, 1.4, cz);
  Game.scene.add(light);
  Game.emergencyLights.push({light, seed:Math.random()*100});
}

/* ---------------------------------------------------------------------- */
/*  DOORS                                                                 */
/* ---------------------------------------------------------------------- */
function createDoor(x, z, locked, id, lengthZ=3.6){
  const mat = locked ? doorLockMat : doorMat;
  const geo = new THREE.BoxGeometry(0.35, WALL_H-0.2, lengthZ);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, (WALL_H-0.2)/2, z);
  mesh.castShadow = true; mesh.receiveShadow = true;
  Game.scene.add(mesh);

  let led = null;
  if(locked){
    led = new THREE.Mesh(new THREE.SphereGeometry(0.09,8,8), new THREE.MeshStandardMaterial({color:0xff2222, emissive:0xff2222, emissiveIntensity:1.5}));
    led.position.set(x+0.22, 2.4, z);
    Game.scene.add(led);
  }

  const collider = addCollider(x-0.3, x+0.3, z-lengthZ/2, z+lengthZ/2);
  const door = {
    mesh, id, locked, open:false, animating:false, collider, led,
    baseY: (WALL_H-0.2)/2,
  };
  Game.doors.push(door);

  mesh.userData.interact = {
    label: locked ? '[E] Unlock Security Door' : '[E] Open Door',
    range: 3.0,
    onUse: ()=> tryOpenDoor(door),
  };
  Game.interactables.push(mesh);
  return door;
}

function tryOpenDoor(door){
  if(door.open || door.animating) return;
  if(door.locked && !(Game.hasKeyA && Game.hasKeyB)){
    Audio_.deniedSound();
    showToast('Access Denied — Requires Keycard A & B', 'warn');
    queueDialogue('ECHO', 'That door needs both access cards. I can feel it resisting.');
    return;
  }
  door.animating = true;
  door.collider.disabled = true;
  Audio_.doorSound();
  if(door.led){ door.led.material.color.set(0x33ff55); door.led.material.emissive.set(0x33ff55); }
  const startY = door.mesh.position.y;
  const targetY = startY + (WALL_H+0.5);
  const t0 = performance.now();
  function anim(){
    const t = Math.min(1,(performance.now()-t0)/1100);
    door.mesh.position.y = startY + (targetY-startY)*easeOutCubic(t);
    if(t<1) requestAnimationFrame(anim);
    else { door.open = true; door.animating = false; }
  }
  requestAnimationFrame(anim);

  if(door.locked && !Game.doorUnlocked){
    Game.doorUnlocked = true;
    setObjectiveStage(3);
    saveCheckpoint();
  }
}
function easeOutCubic(t){ return 1-Math.pow(1-t,3); }

/* ---------------------------------------------------------------------- */
/*  LEVEL BUILD                                                           */
/* ---------------------------------------------------------------------- */
function buildLevel(){
  wallMat = new THREE.MeshStandardMaterial({map: makeNoiseTexture(256,[58,60,66],22,6,2), roughness:0.92, metalness:0.06});
  floorMat = new THREE.MeshStandardMaterial({map: makeNoiseTexture(256,[28,29,32],14,40,10), roughness:0.95, metalness:0.05});
  ceilMat = new THREE.MeshStandardMaterial({color:0x08080a, roughness:1});
  doorMat = new THREE.MeshStandardMaterial({color:0x556070, roughness:0.6, metalness:0.5});
  doorLockMat = new THREE.MeshStandardMaterial({color:0x6b2222, roughness:0.5, metalness:0.6});
  propMat = new THREE.MeshStandardMaterial({color:0x3a3d42, roughness:0.9});
  glowMat = new THREE.MeshStandardMaterial({color:0xbfe8ff, emissive:0xbfe8ff, emissiveIntensity:0.6});

  const roomDefs = [
    {name:'spawn', sizeX:14, sizeZ:14, label:'Sleep Chamber'},
    {name:'security', sizeX:16, sizeZ:14, label:'Security Room'},
    {name:'medical', sizeX:16, sizeZ:14, label:'Medical Bay'},
    {name:'generator', sizeX:16, sizeZ:16, label:'Generator Room'},
    {name:'laboratory', sizeX:18, sizeZ:16, label:'Laboratory'},
    {name:'storage', sizeX:14, sizeZ:14, label:'Storage'},
    {name:'exit', sizeX:12, sizeZ:12, label:'Exit Gate'},
  ];

  let rooms = [];
  for(let i=0;i<roomDefs.length;i++){
    const def = roomDefs[i];
    let cx;
    if(i===0) cx = 0;
    else cx = rooms[i-1].right + CORR_L + def.sizeX/2;
    const room = {
      ...def, center:{x:cx,z:0},
      left: cx-def.sizeX/2, right: cx+def.sizeX/2,
      front: -def.sizeZ/2, back: def.sizeZ/2,
    };
    rooms.push(room);
  }
  Game.rooms = rooms;
  rooms.forEach(r=> Game.roomsByName[r.name]=r);

  // corridors + walls
  for(let i=0;i<rooms.length;i++){
    const r = rooms[i];
    // North/South walls (full length)
    addWallBoxX(r.center.x, r.front, r.sizeX, WALL_T, WALL_H, wallMat);
    addWallBoxX(r.center.x, r.back,  r.sizeX, WALL_T, WALL_H, wallMat);
    // West wall
    if(i===0) addWallBoxZ(r.left, 0, r.sizeZ, WALL_T, WALL_H, wallMat);
    else addWallZWithGap(r.left, 0, r.sizeZ, CORR_W, WALL_T, WALL_H, wallMat);
    // East wall
    if(i===rooms.length-1) addWallBoxZ(r.right, 0, r.sizeZ, WALL_T, WALL_H, wallMat);
    else addWallZWithGap(r.right, 0, r.sizeZ, CORR_W, WALL_T, WALL_H, wallMat);

    // ambient + emergency light per room
    addRoomLight(r.center.x, r.center.z, 0x9fd6ff, 0, 16);
    addEmergencyLight(r.center.x + r.sizeX*0.3, r.center.z);

    if(i>0){
      const prev = rooms[i-1];
      const midX = (prev.right + r.left)/2;
      addWallBoxX(midX, -CORR_W/2, CORR_L, WALL_T, WALL_H, wallMat);
      addWallBoxX(midX,  CORR_W/2, CORR_L, WALL_T, WALL_H, wallMat);
    }
  }

  // floor & ceiling
  const minX = rooms[0].left-6, maxX = rooms[rooms.length-1].right+6;
  const maxHalfZ = Math.max(...rooms.map(r=>r.sizeZ/2))+6;
  const floorGeo = new THREE.PlaneGeometry(maxX-minX, maxHalfZ*2);
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI/2;
  floor.position.set((minX+maxX)/2, 0, 0);
  floor.receiveShadow = true;
  Game.scene.add(floor);

  const ceilGeo = new THREE.PlaneGeometry(maxX-minX, maxHalfZ*2);
  const ceil = new THREE.Mesh(ceilGeo, ceilMat);
  ceil.rotation.x = Math.PI/2;
  ceil.position.set((minX+maxX)/2, WALL_H, 0);
  Game.scene.add(ceil);

  Game.levelBounds = {minX,maxX,minZ:-maxHalfZ,maxZ:maxHalfZ};

  // ---- doors (unlocked at each room's west entry, except spawn) ----
  const unlockedRoomOrder = ['security','medical','generator','laboratory','storage'];
  unlockedRoomOrder.forEach(name=>{
    const r = Game.roomsByName[name];
    createDoor(r.left, 0, false, 'door_'+name);
  });
  // locked security door: at exit room's west entry
  const exitR = Game.roomsByName['exit'];
  createDoor(exitR.left, 0, true, 'door_security_locked');

  // ---- props ----
  buildRoomProps();

  // spawn point
  const spawn = Game.roomsByName['spawn'];
  Game.spawnPoint = new THREE.Vector3(spawn.center.x, EYE_HEIGHT, spawn.center.z);
}

function buildRoomProps(){
  const sec = Game.roomsByName['security'];
  addProp(sec.center.x-4, sec.center.z-4, 2.2,1,1, 0x2f3338);
  addProp(sec.center.x+4, sec.center.z+3, 1.6,1.2,1.6, 0x2b2f33);

  const med = Game.roomsByName['medical'];
  addProp(med.center.x-4, med.center.z-3, 2.4,0.9,1.1, 0xdadfe0);
  addProp(med.center.x-4, med.center.z+3, 2.4,0.9,1.1, 0xdadfe0);
  createItem('keycardA', med.center.x+4, med.center.z-3, 0x4fd8e8, 'Keycard A');

  const gen = Game.roomsByName['generator'];
  addProp(gen.center.x, gen.center.z-4.5, 3.2,2.6,1.8, 0x33383e);
  addProp(gen.center.x-5, gen.center.z+4, 1.6,1.6,1.6, 0x2b2f33);
  createSwitch(gen.center.x, gen.center.z-1.6, gen.center.z);

  const lab = Game.roomsByName['laboratory'];
  addProp(lab.center.x-5, lab.center.z-3, 2.6,1,1.1, 0x3d4348);
  addProp(lab.center.x+5, lab.center.z+3, 2.6,1,1.1, 0x3d4348);
  createItem('keycardB', lab.center.x-5, lab.center.z+4, 0xe8b44f, 'Keycard B');

  const stor = Game.roomsByName['storage'];
  addProp(stor.center.x-4, stor.center.z, 1,3.4,3.4, 0x2c2f33);
  addProp(stor.center.x+4, stor.center.z-4, 1,3.4,3.4, 0x2c2f33);
  addProp(stor.center.x+4, stor.center.z+4, 1,3.4,3.4, 0x2c2f33);

  const ex = Game.roomsByName['exit'];
  createElevator(ex);
}

function createItem(id, x, z, color, label){
  const group = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32,0.36,0.85,10), propMat);
  base.position.set(0,0.42,0);
  group.add(base);
  const card = new THREE.Mesh(new THREE.BoxGeometry(0.32,0.05,0.5), new THREE.MeshStandardMaterial({color, emissive:color, emissiveIntensity:0.7, roughness:0.4}));
  card.position.set(0,0.92,0);
  card.rotation.y = 0.4;
  group.add(card);
  group.position.set(x,0,z);
  group.userData.spin = card;
  Game.scene.add(group);

  group.userData.interact = {
    label: '[E] Pick up '+label,
    range: 2.6,
    onUse: ()=>{
      if(id==='keycardA'){ Game.hasKeyA=true; } else { Game.hasKeyB=true; }
      Audio_.pickupSound();
      showToast(label+' acquired', 'info');
      queueDialogue('ECHO', 'Good. '+label+' secured. '+(Game.hasKeyA&&Game.hasKeyB? 'Both cards retrieved — the security door should respond now.' : 'Keep looking for the other card.'));
      Game.scene.remove(group);
      const idx = Game.interactables.indexOf(group);
      if(idx>=0) Game.interactables.splice(idx,1);
      updateInventoryUI();
      if(Game.hasKeyA && Game.hasKeyB){ setObjectiveStage(2); }
      saveCheckpoint();
    }
  };
  Game.interactables.push(group);
  group.__spinItem = true;
  spinItems.push(group);
}
const spinItems = [];

function createSwitch(x, y, z){
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.5,1.3,0.5), propMat);
  post.position.set(x,0.65,z);
  Game.scene.add(post);
  const lever = new THREE.Mesh(new THREE.BoxGeometry(0.14,0.6,0.14), new THREE.MeshStandardMaterial({color:0xd6462f, emissive:0xd6462f, emissiveIntensity:0.4}));
  lever.position.set(x,1.35,z);
  lever.rotation.z = 0.5;
  Game.scene.add(lever);

  post.userData.interact = {
    label: '[E] Restore Power',
    range: 3.0,
    onUse: ()=>{
      if(Game.powerRestored) return;
      Game.powerRestored = true;
      Audio_.switchSound();
      lever.rotation.z = -0.5;
      lever.material.color.set(0x4fe86f); lever.material.emissive.set(0x4fe86f);
      restorePower();
      setObjectiveStage(1);
      saveCheckpoint();
    }
  };
  Game.interactables.push(post);
}

function createElevator(room){
  const doorGroup = new THREE.Group();
  const frame = new THREE.Mesh(new THREE.BoxGeometry(3.2,4,0.4), new THREE.MeshStandardMaterial({color:0x40454b, metalness:0.5, roughness:0.5}));
  frame.position.set(room.right-1, 2, 0);
  Game.scene.add(frame);
  const shaftLight = new THREE.PointLight(0x88ffcc, 0, 6);
  shaftLight.position.set(room.right-1.6, 2.4, 0);
  Game.scene.add(shaftLight);
  Game.elevatorLight = shaftLight;

  const panel = new THREE.Mesh(new THREE.BoxGeometry(0.5,1,0.4), new THREE.MeshStandardMaterial({color:0x2c2f33, emissive:0x223344, emissiveIntensity:0.4}));
  panel.position.set(room.right-2.6, 1.3, -1.8);
  Game.scene.add(panel);

  panel.userData.interact = {
    label: '[E] Repair Elevator',
    range: 3.2,
    onUse: ()=>{
      if(!Game.powerRestored){
        Audio_.deniedSound();
        showToast('No Power — Restore electricity first', 'warn');
        return;
      }
      if(Game.elevatorRepaired) return;
      showToast('Repairing elevator...', 'info');
      panel.material.emissiveIntensity = 1.2;
      let progress = 0;
      const iv = setInterval(()=>{
        progress++;
        if(progress>=4){
          clearInterval(iv);
          Game.elevatorRepaired = true;
          shaftLight.intensity = 2.2;
          panel.material.emissive.set(0x33ff55);
          showToast('Elevator repaired!', 'info');
          queueDialogue('ECHO', 'Elevator systems restored. Hurry — step inside. It\'s close.');
          setObjectiveStage(4);
          saveCheckpoint();
        }
      }, 700);
    }
  };
  Game.interactables.push(panel);

  Game.elevatorTrigger = {
    minX: room.right-3.4, maxX: room.right-0.3,
    minZ: -1.6, maxZ: 1.6,
  };
}

/* ---------------------------------------------------------------------- */
/*  POWER / LIGHTING                                                      */
/* ---------------------------------------------------------------------- */
function restorePower(){
  Game.roomLights.forEach(rl=>{ rl.base = 1.15+Math.random()*0.3; });
  queueDialogue('ECHO', 'Power restored. Wait— I\'m detecting movement in Sector Three.');
  setTimeout(()=> queueDialogue('ECHO', 'It wasn\'t supposed to still be active. Move quietly, and don\'t stop.'), 4200);
  setTimeout(()=> spawnEnemy(), 6000);
}

/* ---------------------------------------------------------------------- */
/*  ENEMY AI                                                              */
/* ---------------------------------------------------------------------- */
function spawnEnemy(){
  if(Game.enemySpawned) return;
  Game.enemySpawned = true;
  const gen = Game.roomsByName['generator'];
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({color:0x090909, roughness:0.95});
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.32,0.42,1.5,10), bodyMat);
  body.position.y = 0.95;
  group.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.28,10,10), bodyMat);
  head.position.y = 1.85;
  group.add(head);
  const eyeMat = new THREE.MeshStandardMaterial({color:0xff1111, emissive:0xff1111, emissiveIntensity:2});
  const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.045,6,6), eyeMat);
  eyeL.position.set(-0.1,1.87,0.24);
  const eyeR = eyeL.clone(); eyeR.position.x = 0.1;
  group.add(eyeL, eyeR);
  group.position.set(gen.center.x, 0, gen.center.z);
  Game.scene.add(group);

  Game.enemy = {
    group, state:'patrol', target:null, speedPatrol:2.0, speedChase:3.4,
    losTimer:0, lastSeen:0, waypoints: Game.rooms.map(r=>new THREE.Vector3(r.center.x,0,r.center.z)),
    nextThink:0,
  };
  pickNewWaypoint();
}
function pickNewWaypoint(){
  const e = Game.enemy;
  const wp = e.waypoints[Math.floor(Math.random()*e.waypoints.length)];
  e.target = wp.clone();
}

function updateEnemy(delta){
  const e = Game.enemy;
  if(!e) return;
  const playerPos = Game.camera.position;
  const ePos = e.group.position;
  const distToPlayer = ePos.distanceTo(new THREE.Vector3(playerPos.x,0,playerPos.z));

  // line of sight check
  let canSee = false;
  if(distToPlayer < 16){
    const dir = new THREE.Vector3(playerPos.x-ePos.x, 1.4, playerPos.z-ePos.z).normalize();
    const ray = new THREE.Raycaster(new THREE.Vector3(ePos.x, 1.5, ePos.z), dir, 0, distToPlayer);
    const wallMeshes = Game.scene.children.filter(c=>c.material===wallMat);
    const hits = ray.intersectObjects(wallMeshes);
    canSee = hits.length===0;
  }

  if(canSee && distToPlayer < 16){
    if(e.state!=='chase'){ Audio_.stinger(); showToast('It sees you!', 'warn'); }
    e.state = 'chase';
    e.losTimer = 2.2;
  } else if(e.state==='chase'){
    e.losTimer -= delta;
    if(e.losTimer<=0) e.state='patrol';
  }

  let speed = e.speedPatrol;
  let dest;
  if(e.state==='chase'){
    dest = new THREE.Vector3(playerPos.x,0,playerPos.z);
    speed = e.speedChase;
  } else {
    if(!e.target || ePos.distanceTo(e.target) < 1.2) pickNewWaypoint();
    dest = e.target;
  }

  const dir = new THREE.Vector3(dest.x-ePos.x, 0, dest.z-ePos.z);
  const dist = dir.length();
  if(dist>0.05){
    dir.normalize();
    ePos.x += dir.x*speed*delta;
    ePos.z += dir.z*speed*delta;
    e.group.rotation.y = Math.atan2(dir.x, dir.z);
  }
  // bob
  e.group.position.y = Math.sin(performance.now()*0.006)*0.03;

  // contact damage
  if(distToPlayer < 1.15){
    const now = performance.now();
    if(now - Game.lastHitTime > 1100){
      Game.lastHitTime = now;
      damagePlayer(15);
      Audio_.hitSound();
      // knockback
      const push = new THREE.Vector3(playerPos.x-ePos.x, 0, playerPos.z-ePos.z).normalize();
      Game.camera.position.x += push.x*1.4;
      Game.camera.position.z += push.z*1.4;
    }
  }
}

/* ---------------------------------------------------------------------- */
/*  PLAYER / CONTROLS                                                     */
/* ---------------------------------------------------------------------- */
const EYE_HEIGHT = 1.7;
const WALK_SPEED = 4.0, SPRINT_SPEED = 7.0, PLAYER_RADIUS = 0.38;
const GRAVITY = 16, JUMP_FORCE = 5.3;

function resolveCollisionsXZ(x,z,radius){
  for(const c of Game.colliders){
    if(c.disabled) continue;
    const closestX = Math.max(c.minX, Math.min(x, c.maxX));
    const closestZ = Math.max(c.minZ, Math.min(z, c.maxZ));
    const dx = x-closestX, dz = z-closestZ;
    const distSq = dx*dx+dz*dz;
    if(distSq < radius*radius){
      const dist = Math.sqrt(distSq) || 0.0001;
      const overlap = radius-dist;
      x += (dx/dist)*overlap;
      z += (dz/dist)*overlap;
    }
  }
  return {x,z};
}

function updatePlayer(delta){
  const cam = Game.camera;
  const forward = new THREE.Vector3();
  cam.getWorldDirection(forward); forward.y=0; forward.normalize();
  const right = new THREE.Vector3().crossVectors(forward, cam.up).normalize();

  let ix = (Game.keysDown['d']?1:0) - (Game.keysDown['a']?1:0);
  let iz = (Game.keysDown['w']?1:0) - (Game.keysDown['s']?1:0);
  const moveDir = new THREE.Vector3();
  moveDir.addScaledVector(forward, iz);
  moveDir.addScaledVector(right, ix);
  const moving = moveDir.lengthSq() > 0.0001;
  if(moving) moveDir.normalize();

  const wantSprint = Game.keysDown['shift'] && moving && iz>0 && Game.stamina>1;
  const speed = wantSprint ? SPRINT_SPEED : WALK_SPEED;

  if(wantSprint){
    Game.stamina = Math.max(0, Game.stamina - 26*delta);
  } else {
    Game.stamina = Math.min(100, Game.stamina + 15*delta);
  }

  let nx = cam.position.x + moveDir.x*speed*delta;
  let nz = cam.position.z + moveDir.z*speed*delta;
  const resolved = resolveCollisionsXZ(nx,nz,PLAYER_RADIUS);
  const resolved2 = resolveCollisionsXZ(resolved.x,resolved.z,PLAYER_RADIUS);

  // clamp to level bounds
  const lb = Game.levelBounds;
  cam.position.x = Math.min(lb.maxX-1, Math.max(lb.minX+1, resolved2.x));
  cam.position.z = Math.min(lb.maxZ-1, Math.max(lb.minZ+1, resolved2.z));

  // jump / gravity
  if(Game.keysDown[' '] && Game.grounded){
    Game.vertVel = JUMP_FORCE;
    Game.grounded = false;
  }
  Game.vertVel -= GRAVITY*delta;
  cam.position.y += Game.vertVel*delta;
  if(cam.position.y <= EYE_HEIGHT){
    cam.position.y = EYE_HEIGHT;
    Game.vertVel = 0;
    Game.grounded = true;
  }

  // footsteps
  if(moving && Game.grounded){
    Game.distanceWalked += speed*delta;
    const stepDist = wantSprint ? 2.4 : 3.2;
    if(Game.distanceWalked > stepDist){
      Game.distanceWalked = 0;
      Audio_.footstep(wantSprint);
    }
  }

  // health regen
  if(performance.now()-Game.lastDamageTime > 5000 && Game.health<100){
    Game.health = Math.min(100, Game.health + 2*delta);
  }
}

/* ---------------------------------------------------------------------- */
/*  MOUSE LOOK                                                            */
/* ---------------------------------------------------------------------- */
function onMouseMove(e){
  if(document.pointerLockElement !== el.canvas) return;
  const sens = Game.settings.sensitivity * 0.0011;
  Game.yaw -= e.movementX * sens;
  Game.pitch -= e.movementY * sens;
  Game.pitch = Math.max(-Math.PI/2+0.05, Math.min(Math.PI/2-0.05, Game.pitch));
  Game.camera.rotation.set(Game.pitch, Game.yaw, 0, 'YXZ');
}

/* ---------------------------------------------------------------------- */
/*  INTERACTION                                                           */
/* ---------------------------------------------------------------------- */
function updateInteraction(){
  Game.raycaster.setFromCamera({x:0,y:0}, Game.camera);
  const hits = Game.raycaster.intersectObjects(Game.interactables, true);
  let found = null;
  for(const h of hits){
    let obj = h.object;
    while(obj && !obj.userData.interact) obj = obj.parent;
    if(obj && obj.userData.interact && h.distance <= obj.userData.interact.range){
      found = obj; break;
    }
  }
  Game.targetInteractable = found;
  if(found){
    el.interactionPrompt.textContent = found.userData.interact.label;
    el.interactionPrompt.classList.remove('hidden');
  } else {
    el.interactionPrompt.classList.add('hidden');
  }
}
function doInteract(){
  if(Game.targetInteractable){
    Game.targetInteractable.userData.interact.onUse();
  }
}

/* ---------------------------------------------------------------------- */
/*  DAMAGE / HEALTH                                                       */
/* ---------------------------------------------------------------------- */
function damagePlayer(amount){
  Game.health = Math.max(0, Game.health - amount);
  Game.lastDamageTime = performance.now();
  el.damageFlash.classList.add('active');
  setTimeout(()=> el.damageFlash.classList.remove('active'), 260);
  if(Game.health<=0) triggerGameOver();
}

/* ---------------------------------------------------------------------- */
/*  DIALOGUE / QUEST SYSTEM                                               */
/* ---------------------------------------------------------------------- */
function queueDialogue(speaker, text, duration=4600){
  Game.dialogueQueue.push({speaker,text,duration});
  processDialogueQueue();
}
function processDialogueQueue(){
  if(Game.dialogueBusy || Game.dialogueQueue.length===0) return;
  Game.dialogueBusy = true;
  const {speaker,text,duration} = Game.dialogueQueue.shift();
  el.dialogueSpeaker.textContent = speaker;
  el.dialogueText.textContent = text;
  el.dialogueBox.classList.remove('hidden');
  setTimeout(()=>{
    el.dialogueBox.classList.add('hidden');
    Game.dialogueBusy = false;
    setTimeout(processDialogueQueue, 350);
  }, duration);
}

const OBJECTIVE_TEXT = [
  'Restore power to the facility. Find the Generator Room.',
  'Find Keycard A and Keycard B hidden in the facility.',
  'Unlock the Security Door and head for the Exit.',
  'Reach the Elevator and repair it.',
  'Step into the Elevator to escape.',
];
function setObjectiveStage(stage){
  Game.stage = stage;
  updateObjectiveText();
}
function updateObjectiveText(){
  let stage = Game.stage||0;
  let text = OBJECTIVE_TEXT[stage] || 'Escape.';
  if(stage===1){
    if(Game.hasKeyA && !Game.hasKeyB) text = 'Find Keycard B hidden in the facility.';
    else if(Game.hasKeyB && !Game.hasKeyA) text = 'Find Keycard A hidden in the facility.';
  }
  el.objectiveText.textContent = text;
}

function showToast(text, type='info'){
  const div = document.createElement('div');
  div.className = 'toast'+(type==='warn'?' warn':'');
  div.textContent = text;
  el.toastContainer.appendChild(div);
  setTimeout(()=> div.remove(), 3600);
}

function updateInventoryUI(){
  el.inventoryBar.innerHTML = '';
  if(Game.hasKeyA){
    const s = document.createElement('div'); s.className='invSlot keyA'; s.textContent='🪪'; el.inventoryBar.appendChild(s);
  }
  if(Game.hasKeyB){
    const s = document.createElement('div'); s.className='invSlot keyB'; s.textContent='🪪'; el.inventoryBar.appendChild(s);
  }
}

/* ---------------------------------------------------------------------- */
/*  LORE LINES (ambient, random)                                          */
/* ---------------------------------------------------------------------- */
const LORE_LINES = [
  'I still remember fragments of the accident. Static, mostly.',
  'The staff here... they didn\'t leave. Not the way you\'d hope.',
  'Sector logs are corrupted past day 340. I don\'t know why.',
  'You should keep moving. Standing still draws attention down here.',
  'I was built to keep this place running. I failed, once.',
];
function maybeShowLore(){
  const now = performance.now();
  if(Game.dialogueBusy || Game.dialogueQueue.length>0) return;
  if(now - Game.lastLoreTime < 42000) return;
  if(Math.random() < 0.15){
    Game.lastLoreTime = now;
    queueDialogue('ECHO', LORE_LINES[Math.floor(Math.random()*LORE_LINES.length)]);
  } else {
    Game.lastLoreTime = now - 30000;
  }
}

/* ---------------------------------------------------------------------- */
/*  SCENE / RENDERER INIT                                                 */
/* ---------------------------------------------------------------------- */
function initThree(){
  Game.scene = new THREE.Scene();
  Game.scene.background = new THREE.Color(0x030405);
  Game.scene.fog = new THREE.FogExp2(0x030405, Game.settings.fog ? 0.045 : 0.0);

  Game.camera = new THREE.PerspectiveCamera(72, window.innerWidth/window.innerHeight, 0.1, 200);
  Game.camera.rotation.order = 'YXZ';

  Game.renderer = new THREE.WebGLRenderer({canvas: el.canvas, antialias:true});
  Game.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  Game.renderer.setSize(window.innerWidth, window.innerHeight);
  Game.renderer.shadowMap.enabled = true;
  Game.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  Game.renderer.outputEncoding = THREE.sRGBEncoding;
  Game.renderer.toneMapping = THREE.ACESFilmicToneMapping;
  Game.renderer.toneMappingExposure = 1.15;

  const ambient = new THREE.AmbientLight(0x111a22, 0.18);
  Game.scene.add(ambient);
  Game.ambientLight = ambient;

  const flashlight = new THREE.SpotLight(0xfff2d8, 1.4, 26, Math.PI/6.4, 0.45, 1.4);
  flashlight.castShadow = true;
  flashlight.shadow.mapSize.set(1024,1024);
  Game.camera.add(flashlight);
  flashlight.position.set(0,0,0.2);
  const flTarget = new THREE.Object3D();
  flTarget.position.set(0,0,-1);
  Game.camera.add(flTarget);
  flashlight.target = flTarget;
  Game.flashlight = flashlight;
  Game.scene.add(Game.camera);

  Game.raycaster = new THREE.Raycaster();

  buildLevel();

  window.addEventListener('resize', onResize);
}
function onResize(){
  Game.camera.aspect = window.innerWidth/window.innerHeight;
  Game.camera.updateProjectionMatrix();
  Game.renderer.setSize(window.innerWidth, window.innerHeight);
}

/* ---------------------------------------------------------------------- */
/*  MAIN LOOP                                                             */
/* ---------------------------------------------------------------------- */
function animate(){
  requestAnimationFrame(animate);
  const delta = Math.min(0.05, Game.clock.getDelta());

  const t = performance.now()*0.001;
  Game.roomLights.forEach(rl=>{
    const flicker = rl.base>0 ? (Math.sin(t*9+rl.seed)*0.06 + (Math.random()<0.003?-0.4:0)) : 0;
    rl.light.intensity = Math.max(0, rl.base + flicker);
    rl.fixture.material.emissiveIntensity = rl.base>0 ? 0.6+flicker : 0.08;
  });
  Game.emergencyLights.forEach(el2=>{
    el2.light.intensity = 0.28 + Math.sin(t*3+el2.seed)*0.15 + (Math.random()<0.01?0.5:0);
  });
  spinItems.forEach(g=>{ if(g.userData.spin) g.userData.spin.rotation.y += delta*1.3; });

  if(Game.state==='playing'){
    updatePlayer(delta);
    updateInteraction();
    if(Game.enemy) updateEnemy(delta);
    maybeShowLore();
    updateHUD();
    checkElevatorTrigger();
  }

  Game.renderer.render(Game.scene, Game.camera);
}

function checkElevatorTrigger(){
  if(!Game.elevatorRepaired || !Game.elevatorTrigger || Game.won) return;
  const p = Game.camera.position;
  const tz = Game.elevatorTrigger;
  if(p.x>=tz.minX && p.x<=tz.maxX && p.z>=tz.minZ && p.z<=tz.maxZ){
    triggerVictory();
  }
}

function updateHUD(){
  el.healthFill.style.width = Game.health+'%';
  el.staminaFill.style.width = Game.stamina+'%';
  el.vignette.classList.toggle('critical', Game.health<30);
  if(Game.health<30 && Math.random()<0.01){ Audio_.heartbeat(); }
  updateObjectiveText();
}

/* ---------------------------------------------------------------------- */
/*  GAME FLOW: START / PAUSE / GAME OVER / VICTORY                        */
/* ---------------------------------------------------------------------- */
function startNewGame(fromSave){
  el.mainMenu.classList.add('hidden');
  el.loading.classList.remove('hidden');
  el.loaderText.textContent = 'Initializing facility systems...';

  setTimeout(()=>{
    if(!Game.scene){ initThree(); }
    resetWorldState();

    if(fromSave){
      applySaveData(fromSave);
    } else {
      Game.camera.position.copy(Game.spawnPoint);
      Game.yaw = 0; Game.pitch = 0;
      Game.camera.rotation.set(0,0,0,'YXZ');
    }

    Game.clock = new THREE.Clock();
    el.loading.classList.add('hidden');
    el.hud.classList.remove('hidden');
    Game.state = 'playing';
    Audio_.init();
    updateInventoryUI();
    updateObjectiveText();
    requestPointerLockSafe();

    if(!fromSave){
      queueDialogue('ECHO', '...system reboot... voice module online.');
      setTimeout(()=>queueDialogue('ECHO','Hello? Can you hear me? My name is ECHO.'), 4700);
      setTimeout(()=>queueDialogue('ECHO','You have been unconscious for... a significant amount of time.'), 9400);
      setTimeout(()=>queueDialogue('ECHO','This facility has lost primary power. I cannot open the exit without it.'), 14100);
      setTimeout(()=>queueDialogue('ECHO','Please — find the Generator Room and restore electricity.'), 18800);
    } else {
      queueDialogue('ECHO', 'Welcome back. Continuing from your last checkpoint.');
    }
  }, 500);
}

function resetWorldState(){
  Game.health = 100; Game.stamina = 100;
  Game.hasKeyA = false; Game.hasKeyB = false;
  Game.powerRestored = false; Game.doorUnlocked = false; Game.elevatorRepaired = false;
  Game.enemySpawned = false; Game.enemy = null;
  Game.stage = 0; Game.won = false;
  Game.lastDamageTime = -999; Game.lastHitTime=-999;
  Game.roomLights.forEach(rl=> rl.base = 0);
  Game.doors.forEach(d=>{
    d.open=false; d.animating=false; d.collider.disabled=false;
    d.mesh.position.y = d.baseY;
    if(d.led){ d.led.material.color.set(0xff2222); d.led.material.emissive.set(0xff2222); }
  });
  if(Game.enemy && Game.enemy.group){ Game.scene.remove(Game.enemy.group); }
  updateInventoryUI();
}

function applySaveData(data){
  Game.health = data.health; Game.stamina = data.stamina;
  Game.hasKeyA = data.hasKeyA; Game.hasKeyB = data.hasKeyB;
  Game.powerRestored = data.powerRestored; Game.doorUnlocked = data.doorUnlocked;
  Game.elevatorRepaired = data.elevatorRepaired;
  Game.stage = data.stage;

  Game.camera.position.set(data.pos.x, data.pos.y, data.pos.z);
  Game.yaw = data.yaw; Game.pitch = 0;
  Game.camera.rotation.set(0, Game.yaw, 0, 'YXZ');

  if(Game.powerRestored){
    Game.roomLights.forEach(rl=> rl.base = 1.15+Math.random()*0.3);
    spawnEnemy();
  }
  Game.doors.forEach(d=>{
    const shouldOpen = (d.id==='door_security_locked') ? Game.doorUnlocked : true;
    if(shouldOpen && d.id!=='door_security_locked'){ /* atmospheric doors reset closed each load for tension */ }
  });
  if(Game.doorUnlocked){
    const secDoor = Game.doors.find(d=>d.id==='door_security_locked');
    if(secDoor){
      secDoor.open = true; secDoor.collider.disabled = true;
      secDoor.mesh.position.y = secDoor.baseY + WALL_H + 0.5;
      if(secDoor.led){ secDoor.led.material.color.set(0x33ff55); secDoor.led.material.emissive.set(0x33ff55); }
    }
  }
  if(Game.elevatorRepaired && Game.elevatorLight){ Game.elevatorLight.intensity = 2.2; }
  updateInventoryUI();
  updateObjectiveText();
}

function requestPointerLockSafe(){
  try{ el.canvas.requestPointerLock(); }catch(e){}
}

function triggerGameOver(){
  if(Game.state!=='playing') return;
  Game.state = 'gameover';
  document.exitPointerLock();
  el.hud.classList.add('hidden');
  el.gameOverScreen.classList.remove('hidden');
}
function triggerVictory(){
  if(Game.won) return;
  Game.won = true;
  Game.state = 'victory';
  document.exitPointerLock();
  queueDialogue('ECHO', 'You made it... I\'m glad. Goodbye, and — thank you.');
  setTimeout(()=>{
    el.hud.classList.add('hidden');
    el.victoryScreen.classList.remove('hidden');
    localStorage.removeItem('echoSave');
  }, 2600);
}

/* ---------------------------------------------------------------------- */
/*  SAVE / LOAD                                                           */
/* ---------------------------------------------------------------------- */
function saveCheckpoint(){
  const data = {
    health: Game.health, stamina: Game.stamina,
    hasKeyA: Game.hasKeyA, hasKeyB: Game.hasKeyB,
    powerRestored: Game.powerRestored, doorUnlocked: Game.doorUnlocked,
    elevatorRepaired: Game.elevatorRepaired, stage: Game.stage,
    pos: {x:Game.camera.position.x, y:Game.camera.position.y, z:Game.camera.position.z},
    yaw: Game.yaw,
    timestamp: Date.now(),
  };
  try{ localStorage.setItem('echoSave', JSON.stringify(data)); }catch(e){}
}
function loadCheckpoint(){
  try{
    const raw = localStorage.getItem('echoSave');
    if(!raw) return null;
    return JSON.parse(raw);
  }catch(e){ return null; }
}
function saveSettings(){
  try{ localStorage.setItem('echoSettings', JSON.stringify(Game.settings)); }catch(e){}
}
function loadSettings(){
  try{
    const raw = localStorage.getItem('echoSettings');
    if(raw){
      const s = JSON.parse(raw);
      Game.settings = {...Game.settings, ...s};
    }
  }catch(e){}
}

/* ---------------------------------------------------------------------- */
/*  UI WIRING                                                             */
/* ---------------------------------------------------------------------- */
function applySettingsToUI(){
  el.sensSlider.value = Game.settings.sensitivity;
  el.volSlider.value = Game.settings.volume;
  el.fogToggle.checked = Game.settings.fog;
}
function initUI(){
  loadSettings();
  applySettingsToUI();

  const save = loadCheckpoint();
  el.btnContinue.disabled = !save;

  el.btnNewGame.addEventListener('click', ()=>{
    localStorage.removeItem('echoSave');
    startNewGame(null);
  });
  el.btnContinue.addEventListener('click', ()=>{
    const data = loadCheckpoint();
    if(data) startNewGame(data);
  });
  el.btnSettingsMain.addEventListener('click', ()=>{ settingsReturnTo='main'; el.mainMenu.classList.add('hidden'); el.settingsMenu.classList.remove('hidden'); });
  el.btnHowTo.addEventListener('click', ()=>{ el.mainMenu.classList.add('hidden'); el.howToMenu.classList.remove('hidden'); });
  el.btnHowToBack.addEventListener('click', ()=>{ el.howToMenu.classList.add('hidden'); el.mainMenu.classList.remove('hidden'); });

  el.btnSettingsBack.addEventListener('click', ()=>{
    el.settingsMenu.classList.add('hidden');
    if(settingsReturnTo==='main') el.mainMenu.classList.remove('hidden');
    else el.pauseMenu.classList.remove('hidden');
  });
  el.sensSlider.addEventListener('input', e=>{ Game.settings.sensitivity = parseFloat(e.target.value); saveSettings(); });
  el.volSlider.addEventListener('input', e=>{ Game.settings.volume = parseFloat(e.target.value); Audio_.setVolume(Game.settings.volume); saveSettings(); });
  el.fogToggle.addEventListener('change', e=>{
    Game.settings.fog = e.target.checked;
    if(Game.scene) Game.scene.fog.density = Game.settings.fog ? 0.045 : 0.0;
    saveSettings();
  });

  el.btnResume.addEventListener('click', ()=>{ el.pauseMenu.classList.add('hidden'); requestPointerLockSafe(); });
  el.btnSaveGame.addEventListener('click', ()=>{ saveCheckpoint(); showToast('Game Saved'); });
  el.btnSettingsPause.addEventListener('click', ()=>{ settingsReturnTo='pause'; el.pauseMenu.classList.add('hidden'); el.settingsMenu.classList.remove('hidden'); });
  el.btnQuitMenu.addEventListener('click', ()=>{
    el.pauseMenu.classList.add('hidden'); el.hud.classList.add('hidden');
    Game.state='menu'; el.mainMenu.classList.remove('hidden');
    el.btnContinue.disabled = !loadCheckpoint();
  });

  el.btnRetry.addEventListener('click', ()=>{
    el.gameOverScreen.classList.add('hidden');
    const data = loadCheckpoint();
    startNewGame(data || null);
  });
  el.btnGameOverMenu.addEventListener('click', ()=>{
    el.gameOverScreen.classList.add('hidden');
    Game.state='menu'; el.mainMenu.classList.remove('hidden');
    el.btnContinue.disabled = !loadCheckpoint();
  });
  el.btnVictoryMenu.addEventListener('click', ()=>{
    el.victoryScreen.classList.add('hidden');
    Game.state='menu'; el.mainMenu.classList.remove('hidden');
    el.btnContinue.disabled = !loadCheckpoint();
  });

  el.canvas.addEventListener('click', ()=>{
    if(Game.state==='playing') requestPointerLockSafe();
  });

  document.addEventListener('pointerlockchange', ()=>{
    if(document.pointerLockElement !== el.canvas){
      if(Game.state==='playing'){
        Game.state='paused';
        el.pauseMenu.classList.remove('hidden');
      }
    } else {
      if(Game.state==='paused'){
        Game.state='playing';
      }
    }
  });

  document.addEventListener('mousemove', onMouseMove);

  document.addEventListener('keydown', e=>{
    const k = e.key.toLowerCase();
    Game.keysDown[k] = true;
    if(k==='shift') Game.keysDown['shift']=true;
    if(k===' ') e.preventDefault();

    if(Game.state==='playing'){
      if(k==='e') doInteract();
      if(k==='f'){
        Game.flashlightOn = !Game.flashlightOn;
        Game.flashlight.visible = Game.flashlightOn;
        el.flState.textContent = Game.flashlightOn ? 'ON' : 'OFF';
      }
    }
    if(k==='escape'){
      if(Game.state==='playing'){
        document.exitPointerLock();
      } else if(Game.state==='paused'){
        el.pauseMenu.classList.add('hidden');
        requestPointerLockSafe();
      }
    }
  });
  document.addEventListener('keyup', e=>{
    const k = e.key.toLowerCase();
    Game.keysDown[k]=false;
    if(k==='shift') Game.keysDown['shift']=false;
  });
}

/* ---------------------------------------------------------------------- */
/*  BOOTSTRAP                                                             */
/* ---------------------------------------------------------------------- */
function boot(){
  if(typeof THREE === 'undefined'){
    el.loaderText.textContent = 'Failed to load 3D engine. Check your connection.';
    return;
  }
  el.loading.classList.add('hidden');
  initUI();
  animate();
}

window.addEventListener('load', boot);

})();