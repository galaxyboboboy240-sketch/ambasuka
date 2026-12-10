import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CheckoutDisplayState,
  CoopCustomerSnapshot,
  CoopPlayerInfo,
  CoopSimSnapshot,
  CoopStaffSnapshot,
  CoopStoreSnapshot,
  DAILY_EVENT_BY_ID,
  DEFAULT_STORE_NAME,
  DEFAULT_TOUCH_SENSITIVITY,
  DailyEventId,
  DailySalesRecord,
  DaySummaryData,
  DecorationId,
  FLOOR_THEME_BY_ID,
  FloorThemeId,
  FpsLimit,
  GameHudState,
  GraphicsQuality,
  HeldBoxState,
  HiredStaffState,
  HoverTarget,
  LICENSE_BY_ID,
  LicenseId,
  MAX_TOUCH_SENSITIVITY,
  MIN_TOUCH_SENSITIVITY,
  MovingShelfHudState,
  PRODUCTS,
  PRODUCT_LIST,
  PRODUCT_TO_LICENSE,
  PaymentMethod,
  ProductId,
  SAVE_SLOTS,
  STORE_DECORATION_BY_ID,
  STORE_EXPANSIONS,
  SaveSlotId,
  SaveSlotSummary,
  SavedStoreState,
  ShelfCategory,
  ShelfLayoutTransform,
  ShelfStatusHud,
  ShelfTier,
  StaffWorkPhase,
  StoreExpansionLevel,
  WALL_THEME_BY_ID,
  WAREHOUSE_STAFF_BY_ID,
  WAREHOUSE_STAFF_CATALOG,
  WallThemeId,
  WarehouseStaffHudItem,
  WarehouseStaffId,
  canPlaceProductInShelfCategory,
  computeCustomizationRatingBonus,
  createEmptyProductCounts,
  createInitialPrices,
  createInitialWholesalePrices,
  formatRupiah,
  getShelfCatalog,
  getShelfUpgradePrice,
  getStoreLevelProgress,
  getXpThresholdForLevel,
  isProductUnlocked,
  isValidDailyEventId,
  pickNextDailyEvent,
  sanitizeStoreName,
} from '../types/game';
import { soundFX } from './audio';
import {
  CheckoutRig,
  CustomerMeshParts,
  ModelFactory,
  RemotePlayerMeshParts,
  ShelfSlotRef,
  createSurfaceMaterial,
} from './models';
import {
  MultiplayerClient,
  RoomJoinedPayload,
  StoreEventPayload,
} from './multiplayer';
import {
  ReactionTone,
  createCeilingTexture,
  createCorkboardTexture,
  createExteriorStoreSignTexture,
  createFloorThemeTexture,
  createPromoPosterTexture,
  createQueueDecalTexture,
  createSignTexture,
  createWallThemeTexture,
  createWelcomeMatTexture,
  createWindowHoursDecalTexture,
  drawOpenClosedSignCanvas,
  drawPosScreenCanvas,
  drawReactionBubbleCanvas,
  setMobileTextureMode,
} from './textures';

interface CrateEntity {
  id: string;
  productId: ProductId;
  count: number;
  maxCount: number;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
}

interface CheckoutBeltItem {
  productId: ProductId;
  name: string;
  price: number;
  scanned: boolean;
  mesh: THREE.Group;
  hitMesh: THREE.Mesh;
  targetPos: THREE.Vector3;
}

type CustomerPhase = 'entering' | 'browsing' | 'picking' | 'queuing' | 'at_register' | 'paying' | 'leaving';

interface CustomerEntity {
  id: string;
  name: string;
  shirtColor: number;
  hairColor: number;
  parts: CustomerMeshParts;
  phase: CustomerPhase;
  waypoints: THREE.Vector3[];
  targetShelfSlot: ShelfSlotRef | null;
  visitedSlots: Set<ShelfSlotRef>;
  sawOverpriced: boolean;
  sawAboveRecommended: boolean;
  bestPriceTone: 'cheap' | 'fair' | 'pricey' | null;
  desiredCount: number;
  basket: { productId: ProductId; price: number }[];
  waitTimer: number;
  walkCycle: number;
  paymentMethod: PaymentMethod;
  cashGiven: number;
  queueIndex: number;
  reactionTimer: number;
  maxPatience: number;
  patienceRemaining: number;
  patienceWarned: boolean;
  lastReactionText?: string;
  lastReactionTone?: ReactionTone;
  targetPos?: THREE.Vector3;
  targetRotY?: number;
}

interface RemotePlayerEntity {
  id: string;
  name: string;
  color: string;
  isHost: boolean;
  parts: RemotePlayerMeshParts;
  targetPos: THREE.Vector3;
  targetYaw: number;
  walkCycle: number;
  heldBox: HeldBoxState | null;
  heldBoxVisualProductId?: ProductId | null;
}

interface StaffEntity {
  id: WarehouseStaffId;
  parts: RemotePlayerMeshParts;
  phase: StaffWorkPhase;
  statusText: string;
  waypoints: THREE.Vector3[];
  targetCrateId: string | null;
  targetShelfSlot: ShelfSlotRef | null;
  heldBox: HeldBoxState | null;
  heldBoxVisualProductId?: ProductId | null;
  waitTimer: number;
  walkCycle: number;
  actionCooldown: number;
  standbyPos: THREE.Vector3;
  targetPos?: THREE.Vector3;
  targetRotY?: number;
}

interface AABB {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface ShelfBayConfig {
  index: number;
  category: ShelfCategory;
  x: number;
  z: number;
  rotY: number;
  label: string;
  starterTier: ShelfTier | null;
  requiredExpansion: StoreExpansionLevel;
}

interface InstalledShelfEntity {
  bayIndex: number;
  category: ShelfCategory;
  tier: ShelfTier;
  group: THREE.Group;
  signMesh: THREE.Mesh;
  slots: ShelfSlotRef[];
  collider: AABB;
  doorPivot?: THREE.Group;
  doorHitMesh?: THREE.Mesh;
  doorPivotRight?: THREE.Group;
  doorHitMeshRight?: THREE.Mesh;
  doorOpen?: boolean;
  doorAngle?: number;
  customerOpenTimer?: number;
  lastSlotVisible?: boolean;
}

const SHELF_BAYS: ShelfBayConfig[] = [
  { index: 0, category: 'general', x: -3.2, z: -3.6, rotY: 0, label: 'RAK 1 · SNACK', starterTier: 1, requiredExpansion: 0 },
  { index: 1, category: 'general', x: 1.4, z: -3.6, rotY: 0, label: 'RAK 2 · SARAPAN', starterTier: null, requiredExpansion: 0 },
  { index: 2, category: 'general', x: -3.2, z: -0.2, rotY: 0, label: 'RAK 3 · HARIAN', starterTier: null, requiredExpansion: 0 },
  { index: 3, category: 'general', x: 1.1, z: -5.92, rotY: 0, label: 'RAK 4 · HEMAT', starterTier: null, requiredExpansion: 0 },
  { index: 4, category: 'general', x: 5.0, z: -1.1, rotY: -Math.PI / 2, label: 'RAK 5 · SPESIAL', starterTier: null, requiredExpansion: 0 },
  { index: 5, category: 'general', x: -3.2, z: 1.65, rotY: 0, label: 'RAK 6 · EKSTRA', starterTier: null, requiredExpansion: 0 },
  { index: 6, category: 'fruit', x: -6.92, z: -1.9, rotY: Math.PI / 2, label: 'RAK BUAH 1 · SEGAR', starterTier: null, requiredExpansion: 0 },
  { index: 7, category: 'fruit', x: -4.45, z: 5.82, rotY: Math.PI, label: 'RAK BUAH 2 · MANIS', starterTier: null, requiredExpansion: 0 },
  { index: 8, category: 'fruit', x: 3.9, z: 5.82, rotY: Math.PI, label: 'RAK BUAH 3 · PILIHAN', starterTier: null, requiredExpansion: 0 },
  { index: 9, category: 'fridge', x: -5.15, z: -5.98, rotY: 0, label: 'KULKAS 1 · DINGIN', starterTier: null, requiredExpansion: 0 },
  { index: 10, category: 'fridge', x: -3.75, z: -5.98, rotY: 0, label: 'KULKAS 2 · SEGAR', starterTier: null, requiredExpansion: 0 },
  { index: 11, category: 'fridge', x: -2.35, z: -5.98, rotY: 0, label: 'KULKAS 3 · MINUMAN', starterTier: null, requiredExpansion: 0 },
  // Expansion 1 (+1/4 Room: z in [-9.75, -6.5])
  { index: 12, category: 'general', x: -3.2, z: -8.15, rotY: 0, label: 'RAK 7 · GROSIR', starterTier: null, requiredExpansion: 1 },
  { index: 13, category: 'general', x: 2.0, z: -8.15, rotY: 0, label: 'RAK 8 · KELUARGA', starterTier: null, requiredExpansion: 1 },
  { index: 14, category: 'fridge', x: 5.55, z: -8.15, rotY: 0, label: 'KULKAS 4 · DINGIN', starterTier: null, requiredExpansion: 1 },
  // Expansion 2 (+1/2 Room: z in [-13.0, -9.75])
  { index: 15, category: 'general', x: -3.2, z: -11.35, rotY: 0, label: 'RAK 9 · DAPUR', starterTier: null, requiredExpansion: 2 },
  { index: 16, category: 'fruit', x: -6.92, z: -11.35, rotY: Math.PI / 2, label: 'RAK BUAH 4 · TROPIS', starterTier: null, requiredExpansion: 2 },
  { index: 17, category: 'fridge', x: 2.0, z: -11.35, rotY: 0, label: 'KULKAS 5 · SEGAR', starterTier: null, requiredExpansion: 2 },
  // Expansion 3 (+3/4 Room: z in [-16.25, -13.0])
  { index: 18, category: 'general', x: 1.8, z: -14.7, rotY: 0, label: 'RAK 10 · PREMIUM', starterTier: null, requiredExpansion: 3 },
  { index: 19, category: 'fruit', x: -6.92, z: -14.7, rotY: Math.PI / 2, label: 'RAK BUAH 5 · PANEN', starterTier: null, requiredExpansion: 3 },
  { index: 20, category: 'fridge', x: -3.2, z: -14.7, rotY: 0, label: 'KULKAS 6 · MINUMAN', starterTier: null, requiredExpansion: 3 },
];

const CUSTOMER_NAMES = [
  'Budi',
  'Siti',
  'Andi',
  'Dewi',
  'Rizky',
  'Putri',
  'Hendra',
  'Maya',
  'Agus',
  'Nadia',
];

const SHIRT_COLORS = [0x2563eb, 0xdc2626, 0x059669, 0xd97706, 0x7c3aed, 0x0891b2, 0xe11d48];
const HAIR_COLORS = [0x1c1917, 0x451a03, 0x78350f, 0x27272a];

// Reusable math temporaries (zero per-frame GC)
const _centerNDC = new THREE.Vector2(0, 0);
const _tapNDC = new THREE.Vector2(0, 0);
const _sampleNDC = new THREE.Vector2(0, 0);
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _moveDir = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _toOther = new THREE.Vector3();
const _worldPos = new THREE.Vector3();
const _projVec = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);
const _instPos = new THREE.Vector3();
const _instQuat = new THREE.Quaternion();
const _instScale = new THREE.Vector3();
const _instMatrix = new THREE.Matrix4();
const _instLocalOffset = new THREE.Vector3();
const _instColor = new THREE.Color();
const _nearInteractables: THREE.Object3D[] = [];
const _TAP_RING_DIRS: readonly [number, number][] = [
  [1, 0],
  [0.7071, 0.7071],
  [0, 1],
  [-0.7071, 0.7071],
  [-1, 0],
  [-0.7071, -0.7071],
  [0, -1],
  [0.7071, -0.7071],
];
const _TAP_RING_OUTER_DIRS: readonly [number, number][] = [
  [0.9239, 0.3827],
  [0.3827, 0.9239],
  [-0.3827, 0.9239],
  [-0.9239, 0.3827],
  [-0.9239, -0.3827],
  [-0.3827, -0.9239],
  [0.3827, -0.9239],
  [0.9239, -0.3827],
];

interface LightKeyframe {
  minute: number;
  sky: number;
  fog: number;
  sunColor: number;
  sunIntensity: number;
  sunPos: [number, number, number];
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  mobileHemiIntensity: number;
  pointIntensity: number;
  ledIntensity: number;
  envIntensity: number;
  exposure: number;
}

const LIGHT_KEYFRAMES: LightKeyframe[] = [
  {
    minute: 480,
    sky: 0xdbeafe,
    fog: 0xdbeafe,
    sunColor: 0xfff1d6,
    sunIntensity: 1.0,
    sunPos: [-4, 7.5, 8],
    hemiSky: 0xeef2f6,
    hemiGround: 0x9c8b78,
    hemiIntensity: 0.6,
    mobileHemiIntensity: 0.76,
    pointIntensity: 6.5,
    ledIntensity: 0.55,
    envIntensity: 0.94,
    exposure: 0.94,
  },
  {
    minute: 750,
    sky: 0xbae6fd,
    fog: 0xd0ebff,
    sunColor: 0xfffbeb,
    sunIntensity: 1.18,
    sunPos: [2, 11, 5.5],
    hemiSky: 0xf8fafc,
    hemiGround: 0xa89984,
    hemiIntensity: 0.68,
    mobileHemiIntensity: 0.84,
    pointIntensity: 5.5,
    ledIntensity: 0.45,
    envIntensity: 1.0,
    exposure: 0.96,
  },
  {
    minute: 990,
    sky: 0xfde68a,
    fog: 0xfde68a,
    sunColor: 0xfdba74,
    sunIntensity: 0.9,
    sunPos: [7, 5.8, 5],
    hemiSky: 0xfef3c7,
    hemiGround: 0x8a735e,
    hemiIntensity: 0.52,
    mobileHemiIntensity: 0.68,
    pointIntensity: 9.5,
    ledIntensity: 0.9,
    envIntensity: 0.82,
    exposure: 0.92,
  },
  {
    minute: 1095,
    sky: 0x6d4c73,
    fog: 0x614468,
    sunColor: 0xfb923c,
    sunIntensity: 0.4,
    sunPos: [9, 3.2, 4],
    hemiSky: 0x94a3b8,
    hemiGround: 0x615247,
    hemiIntensity: 0.38,
    mobileHemiIntensity: 0.58,
    pointIntensity: 13.5,
    ledIntensity: 1.25,
    envIntensity: 0.58,
    exposure: 0.89,
  },
  {
    minute: 1200,
    sky: 0x0f172a,
    fog: 0x0f172a,
    sunColor: 0x93c5fd,
    sunIntensity: 0.18,
    sunPos: [6, 8, -4],
    hemiSky: 0x334155,
    hemiGround: 0x574c43,
    hemiIntensity: 0.32,
    mobileHemiIntensity: 0.54,
    pointIntensity: 16.0,
    ledIntensity: 1.55,
    envIntensity: 0.42,
    exposure: 0.88,
  },
];

let cachedSoftwareGl: boolean | null = null;

function detectSoftwareWebGL(): boolean {
  if (cachedSoftwareGl !== null) return cachedSoftwareGl;
  try {
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = 1;
    probeCanvas.height = 1;
    const gl = probeCanvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false });
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    cachedSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    return cachedSoftwareGl;
  } catch {
    return false;
  }
}

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0
  );
}

export class SupermarketEngine {
  private container: HTMLElement;
  private onHudUpdate: (state: GameHudState) => void;

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private hemiLight!: THREE.HemisphereLight;
  private keyLight!: THREE.DirectionalLight;
  private fillLight: THREE.PointLight | null = null;
  private checkoutLight: THREE.PointLight | null = null;
  private ceilingLedMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial | null = null;
  private readonly _skyColor = new THREE.Color(0xdbeafe);
  private readonly _fogColor = new THREE.Color(0xdbeafe);
  private readonly _tempColorA = new THREE.Color();
  private readonly _tempColorB = new THREE.Color();
  private isSoftwareGl: boolean;
  private isTouchMode: boolean;
  private fastShader: boolean;
  private graphicsQuality: GraphicsQuality;
  private readonly graphicsStorageKey = 'toko_segar_graphics_v1';
  private fpsLimit: FpsLimit;
  private readonly fpsStorageKey = 'toko_segar_fps_v1';
  private touchSensitivity: number;
  private readonly touchSensitivityStorageKey = 'toko_segar_touch_sensitivity_v1';
  private lastRenderPerfTime = 0;
  private lastClockMinute = -1;
  private envTexture: THREE.Texture | null = null;
  private modelFactory!: ModelFactory;
  private anisotropy = 1;

  private frameId = 0;
  private disposed = false;
  private initialized = false;
  private contextLost = false;
  private webglError: string | null = null;
  private lastTime = performance.now();
  private currentMaxDpr = 1.5;
  private shadowUpdateTimer = 0;
  private raycastCooldown = 0;
  private staticTextures: THREE.Texture[] = [];
  private forceRenderFrames = 2;
  private lastRenderModal: GameHudState['activeModal'] = 'none';
  private lastRenderStarted = false;
  private savePendingTimer = 0;
  private saveUsingIdle = false;
  private saveDirty = false;
  private lastPatienceEmitSec = -1;
  private cachedSalesHistory: DailySalesRecord[] = [];
  private salesHistoryDirty = true;
  private cachedShelfStockCounts: Record<ProductId, number> = createEmptyProductCounts();
  private cachedWarehouseBoxCounts: Record<ProductId, number> = createEmptyProductCounts();
  private cachedShelvesHud: ShelfStatusHud[] = [];
  private inventoryHudDirty = true;
  private cachedPricesHud: Record<ProductId, number> = createInitialPrices();
  private cachedMarketPricesHud: Record<ProductId, number> = createInitialPrices();
  private cachedWholesalePricesHud: Record<ProductId, number> = createInitialWholesalePrices();
  private cachedDayProductSalesHud: Record<ProductId, number> = createEmptyProductCounts();
  private pricesHudDirty = true;
  private productSalesHudDirty = true;
  private lastHudEmitTime = 0;

  // Player state
  private yaw = 0;
  private pitch = -0.05;
  private targetYaw = 0;
  private targetPitch = -0.05;
  private playerPos = new THREE.Vector3(0.4, 1.65, 3.8);
  private playerVelX = 0;
  private playerVelZ = 0;
  private keys: Record<string, boolean> = {};
  private touchMoveX = 0;
  private touchMoveZ = 0;
  private isPointerLocked = false;
  private pointerLockSupported = true;
  private isDraggingLook = false;
  private lastDragX = 0;
  private lastDragY = 0;
  private activeLookTouchId: number | null = null;
  private lastTouchX = 0;
  private lastTouchY = 0;
  private lookTouchStartX = 0;
  private lookTouchStartY = 0;
  private lookTouchStartTime = 0;
  private lookTouchMoved = false;
  private lastTouchTimestamp = 0;

  // Held box state
  private heldBox: { productId: ProductId; count: number; maxCount: number } | null = null;
  private heldBoxAnchor = new THREE.Group();
  private heldBoxVisual: THREE.Group | null = null;
  private heldBoxVisualProductId: ProductId | null = null;
  private heldBoxBobTime = 0;

  // Game economy & day cycle
  private hasStarted = false;
  private activeModal: GameHudState['activeModal'] = 'none';
  private balance = 500000;
  private day = 1;
  private dailyEvent: DailyEventId = 'normal';
  private minuteOfDay = 480; // 08:00
  private readonly closeMinute = 1200; // 20:00
  private isStoreClosing = false;
  private timeScale: 1 | 3 = 1;
  private dayRevenue = 0;
  private dayExpenses = 0;
  private dayOperatingCost = 0;
  private dayOperatingCostCharged = false;
  private dayStaffWages = 0;
  private dayCustomersServed = 0;
  private dayItemsSold = 0;
  private dayProductSales: Record<ProductId, number> = createEmptyProductCounts();
  private salesHistory: DailySalesRecord[] = [];
  private daySummary: DaySummaryData | null = null;
  private editingPriceProduct: ProductId | null = null;
  private storeRating = 4.2;
  private storeXp = 0;
  private unlockedLicenses: LicenseId[] = ['starter'];
  private hiredStaff: HiredStaffState[] = [];
  private staffEntities = new Map<WarehouseStaffId, StaffEntity>();
  private expansionLevel: StoreExpansionLevel = 0;

  private prices: Record<ProductId, number> = createInitialPrices();
  private marketPrices: Record<ProductId, number> = createInitialPrices();
  private wholesalePrices: Record<ProductId, number> = createInitialWholesalePrices();

  // World entities
  private colliders: AABB[] = [];
  private interactables: THREE.Object3D[] = [];
  private raycaster = new THREE.Raycaster();
  private shelfSlots: ShelfSlotRef[] = [];
  private shelfSlotLookup = new Map<number, ShelfSlotRef>();
  private installedShelves: InstalledShelfEntity[] = [];
  private crates: CrateEntity[] = [];
  private productInstancedMeshes = new Map<string, THREE.InstancedMesh>();
  private productInstanceBuckets = new Map<
    string,
    {
      geo: THREE.BufferGeometry;
      mat: THREE.Material;
      matrices: Float32Array;
      colors: Float32Array | null;
      uvRects: Float32Array | null;
      capacity: number;
      count: number;
    }
  >();
  private productInstancesDirty = true;
  private storeName = DEFAULT_STORE_NAME;
  private floorTheme: FloorThemeId = 'terrazzo_klasik';
  private wallTheme: WallThemeId = 'sage_klasik';
  private unlockedFloorThemes: FloorThemeId[] = ['terrazzo_klasik'];
  private unlockedWallThemes: WallThemeId[] = ['sage_klasik'];
  private ownedDecorations: DecorationId[] = [];
  private activeDecorations: DecorationId[] = [];
  private shelfLayouts: ShelfLayoutTransform[] = SHELF_BAYS.map((b) => ({
    x: b.x,
    z: b.z,
    rotY: b.rotY,
  }));
  private decorationGroups = new Map<DecorationId, THREE.Group>();
  private customerLoungeCollider: AABB | null = null;
  private entranceSignMesh: THREE.Mesh | null = null;
  private exteriorSignMesh: THREE.Mesh | null = null;
  private structureWallTex: THREE.CanvasTexture | null = null;
  private movingShelf: MovingShelfHudState | null = null;
  private ghostGroup: THREE.Group | null = null;
  private ghostBoxMat: THREE.MeshBasicMaterial | null = null;
  private ghostArrowMat: THREE.MeshBasicMaterial | null = null;
  private readonly floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly _planeIntersect = new THREE.Vector3();

  private storeStructureGroup: THREE.Group | null = null;
  private structureFloorTex: THREE.CanvasTexture | null = null;
  private structureCeilingTex: THREE.CanvasTexture | null = null;
  private structureFloorMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial | null = null;
  private structureWallMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial | null = null;
  private structureBaseboardMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial | null = null;
  private structureCeilingMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial | null = null;
  private structureBeamMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial | null = null;
  private structureFixtureFrameMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial | null = null;
  private backWallAc: THREE.Object3D | null = null;
  private backWallClock: THREE.Object3D | null = null;
  private backWallCorkboardFrame: THREE.Object3D | null = null;
  private backWallCorkboard: THREE.Object3D | null = null;
  private backWallPoster: THREE.Object3D | null = null;
  private plantBL: THREE.Object3D | null = null;
  private plantBR: THREE.Object3D | null = null;
  private plantBLCollider: AABB | null = null;
  private checkoutRig!: CheckoutRig;
  private doorSignCanvas!: HTMLCanvasElement;
  private doorSignTexture!: THREE.CanvasTexture;
  private clockHourHand: THREE.Object3D | null = null;
  private clockMinuteHand: THREE.Object3D | null = null;
  private customers: CustomerEntity[] = [];
  private customerPartsPool: CustomerMeshParts[] = [];
  private customerSpawnTimer = 4;
  private nextCrateId = 1;
  private nextCustomerId = 1;

  // Active checkout session
  private activeCustomer: CustomerEntity | null = null;
  private beltItems: CheckoutBeltItem[] = [];
  private cashDrawerBounce = 0;

  // Hover & Toast
  private currentHover: HoverTarget | null = null;
  private toastMessage: string | null = null;
  private toastTimer = 0;
  private hudSyncAccumulator = 0;
  private autoSaveAccumulator = 0;
  private hudDirty = true;
  private hasSavedProgress = false;
  private readonly legacyStorageKey = 'toko_segar_3d_save_v1';
  private readonly activeSlotStorageKey = 'toko_segar_active_slot_v1';
  private activeSaveSlot: SaveSlotId = 1;
  private cachedSaveSlotSummaries: SaveSlotSummary[] = [];
  private saveSlotsDirty = true;

  // Co-op multiplayer
  private coopClient!: MultiplayerClient;
  private coopPlayersList: CoopPlayerInfo[] = [];
  private coopConnected = false;
  private remotePlayers = new Map<string, RemotePlayerEntity>();
  private _incomingCustomerIds = new Set<string>();
  private coopSimEmitTimer = 0;
  private pendingCoopCallbacks: { onJoined?: () => void; onError?: (msg: string) => void } | null = null;

  // Door positions & queue layout
  private readonly doorOutsidePos = new THREE.Vector3(0, 0, 8.8);
  private readonly doorInsidePos = new THREE.Vector3(0, 0, 5.4);

  // Bound event listeners
  private handleResizeBound: () => void;
  private handleKeyDownBound: (e: KeyboardEvent) => void;
  private handleKeyUpBound: (e: KeyboardEvent) => void;
  private handleMouseMoveBound: (e: MouseEvent) => void;
  private handleMouseDownBound: (e: MouseEvent) => void;
  private handleMouseUpBound: () => void;
  private handleBlurBound: () => void;
  private handleVisibilityChangeBound: () => void;
  private handleTouchStartBound: (e: TouchEvent) => void;
  private handleTouchMoveBound: (e: TouchEvent) => void;
  private handleTouchEndBound: (e: TouchEvent) => void;
  private handleContextMenuBound: (e: MouseEvent) => void;
  private handlePointerLockChangeBound: () => void;
  private handlePointerLockErrorBound: () => void;
  private handleContextLostBound: (e: Event) => void;
  private handleContextRestoredBound: () => void;

  constructor(container: HTMLElement, onHudUpdate: (state: GameHudState) => void) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.isSoftwareGl = detectSoftwareWebGL();
    this.isTouchMode = detectTouchDevice();
    this.graphicsQuality = this.loadGraphicsQuality();
    this.fpsLimit = this.loadFpsLimit();
    this.touchSensitivity = this.loadTouchSensitivity();
    this.fastShader = this.isSoftwareGl || this.isTouchMode || this.graphicsQuality === 'low';
    setMobileTextureMode(this.isSoftwareGl || this.isTouchMode || this.graphicsQuality === 'low');
    if (this.isTouchMode) {
      this.pointerLockSupported = false;
    }

    this.handleResizeBound = this.onResize.bind(this);
    this.handleKeyDownBound = this.onKeyDown.bind(this);
    this.handleKeyUpBound = this.onKeyUp.bind(this);
    this.handleMouseMoveBound = this.onMouseMove.bind(this);
    this.handleMouseDownBound = this.onMouseDown.bind(this);
    this.handleMouseUpBound = this.onMouseUp.bind(this);
    this.handleBlurBound = this.clearInputs.bind(this);
    this.handleVisibilityChangeBound = this.onVisibilityChange.bind(this);
    this.handleTouchStartBound = this.onTouchStart.bind(this);
    this.handleTouchMoveBound = this.onTouchMove.bind(this);
    this.handleTouchEndBound = this.onTouchEnd.bind(this);
    this.handleContextMenuBound = (e) => e.preventDefault();
    this.handlePointerLockChangeBound = this.onPointerLockChange.bind(this);
    this.handlePointerLockErrorBound = this.onPointerLockError.bind(this);
    this.handleContextLostBound = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      cancelAnimationFrame(this.frameId);
      clearTimeout(this.frameId);
      this.clearInputs();
      this.showToast('Grafis 3D terjeda sementara, memulihkan...');
      this.emitHudState();
    };
    this.handleContextRestoredBound = () => {
      this.contextLost = false;
      this.lastTime = performance.now();
      this.lastRenderPerfTime = 0;
      this.showToast('Grafis 3D berhasil dipulihkan!');
      this.scheduleNextTick();
      this.emitHudState();
    };

    this.coopClient = new MultiplayerClient({
      onJoined: (payload) => this.handleCoopJoined(payload),
      onRoomError: (message) => this.handleCoopRoomError(message),
      onPlayerJoined: (player, players) => this.handleCoopPlayerJoined(player, players),
      onPlayerLeft: (payload) => this.handleCoopPlayerLeft(payload),
      onPlayerMoved: (payload) => this.handleCoopPlayerMoved(payload),
      onStoreEvent: (payload) => this.handleCoopStoreEvent(payload),
      onStoreRejected: (reason) => {
        soundFX.playError();
        this.showToast(reason);
      },
      onSimCustomerTook: (payload) => this.handleCoopCustomerTook(payload),
      onSimSnapshot: (snapshot) => this.applyCoopSimSnapshot(snapshot),
      onConnectionChange: (connected) => {
        this.coopConnected = connected;
        this.hudDirty = true;
      },
    });

    if (!this.initScene()) {
      this.emitHudState();
      return;
    }

    this.initialized = true;
    this.activeSaveSlot = this.loadActiveSaveSlot();
    this.migrateLegacySaveIfNeeded();
    this.buildStoreEnvironment();
    this.syncSceneMaterialsForEnv(this.graphicsQuality === 'high' && !this.isSoftwareGl);
    if (!this.loadProgress()) {
      this.rollDailyMarketAndWholesalePrices(false);
    }
    this.saveSlotsDirty = true;
    this.updateDayLighting();
    this.refreshDoorSign();
    if (this.clockHourHand && this.clockMinuteHand) {
      const hours = (this.minuteOfDay / 60) % 12;
      const mins = this.minuteOfDay % 60;
      this.clockHourHand.rotation.z = -(hours / 12) * Math.PI * 2;
      this.clockMinuteHand.rotation.z = -(mins / 60) * Math.PI * 2;
    }
    if (this.productInstancesDirty) {
      this.rebuildProductInstances();
    }
    this.modelFactory.flushPriceAtlas(this.renderer);
    this.bindEvents();
    this.emitHudState();

    // Precompile shaders asynchronously on mobile while still in lobby to avoid mid-swipe hitches
    if (!this.isSoftwareGl) {
      if (this.isTouchMode && typeof this.renderer.compileAsync === 'function') {
        void this.renderer.compileAsync(this.scene, this.camera).catch(() => {});
      } else if (!this.isTouchMode) {
        try {
          this.renderer.compile(this.scene, this.camera);
        } catch {
          // Ignore non-fatal pre-compile errors; shaders will compile on demand
        }
      }
    }

    this.lastTime = performance.now();
    this.scheduleNextTick();
  }

  private createRendererWithFallback(_isMobilePerf: boolean): THREE.WebGLRenderer | null {
    const enableAntialias =
      !this.isSoftwareGl && !this.isTouchMode && this.graphicsQuality !== 'low';
    const attempts: THREE.WebGLRendererParameters[] = [
      {
        antialias: enableAntialias,
        alpha: false,
        stencil: false,
        powerPreference: 'high-performance',
      },
      {
        antialias: false,
        alpha: false,
        stencil: false,
        powerPreference: 'default',
        failIfMajorPerformanceCaveat: false,
      },
    ];

    let lastError: unknown = null;
    for (const opts of attempts) {
      try {
        const renderer = new THREE.WebGLRenderer(opts);
        const gl = renderer.getContext();
        if (!gl || gl.isContextLost()) {
          renderer.dispose();
          continue;
        }
        return renderer;
      } catch (err) {
        lastError = err;
      }
    }

    const msg = lastError instanceof Error ? lastError.message : String(lastError ?? '');
    if (/context loss|blocked/i.test(msg)) {
      this.webglError =
        'Browser memblokir grafis WebGL sementara karena sesi sebelumnya terputus. Tutup lalu buka ulang tab ini atau muat ulang halaman untuk melanjutkan.';
    } else {
      this.webglError =
        'Perangkat atau browser gagal memulai grafis 3D WebGL. Pastikan akselerasi grafis aktif lalu coba muat ulang halaman.';
    }
    return null;
  }

  private loadGraphicsQuality(): GraphicsQuality {
    try {
      const saved = localStorage.getItem(this.graphicsStorageKey);
      if (saved === 'low' || saved === 'medium' || saved === 'high') {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'medium';
  }

  private loadFpsLimit(): FpsLimit {
    try {
      const saved = localStorage.getItem(this.fpsStorageKey);
      if (saved !== null) {
        const parsed = Number(saved);
        if (parsed === 30 || parsed === 45 || parsed === 60 || parsed === 90 || parsed === 0) {
          return parsed;
        }
      }
    } catch {
      // ignore storage errors
    }
    return this.isTouchMode ? 60 : 0;
  }

  private normalizeTouchSensitivity(value: number): number {
    if (!Number.isFinite(value)) return DEFAULT_TOUCH_SENSITIVITY;
    const clamped = THREE.MathUtils.clamp(value, MIN_TOUCH_SENSITIVITY, MAX_TOUCH_SENSITIVITY);
    return Math.round(clamped * 10) / 10;
  }

  private loadTouchSensitivity(): number {
    try {
      const saved = localStorage.getItem(this.touchSensitivityStorageKey);
      if (saved !== null) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed)) {
          return this.normalizeTouchSensitivity(parsed);
        }
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_TOUCH_SENSITIVITY;
  }

  private getDprBounds(): { minDpr: number; maxDpr: number; nativeDpr: number } {
    const nativeDpr = window.devicePixelRatio || 1;
    if (this.isTouchMode) {
      if (this.graphicsQuality === 'low') {
        return {
          nativeDpr,
          minDpr: Math.min(nativeDpr, 1.15),
          maxDpr: Math.min(nativeDpr, 1.35),
        };
      }
      if (this.graphicsQuality === 'medium') {
        return {
          nativeDpr,
          minDpr: Math.min(nativeDpr, 1.4),
          maxDpr: Math.min(nativeDpr, 1.75),
        };
      }
      return {
        nativeDpr,
        minDpr: Math.min(nativeDpr, 1.75),
        maxDpr: Math.min(nativeDpr, 2.15),
      };
    }
    if (this.graphicsQuality === 'low') {
      return {
        nativeDpr,
        minDpr: Math.min(nativeDpr, 1.25),
        maxDpr: Math.min(nativeDpr, 1.5),
      };
    }
    if (this.graphicsQuality === 'medium') {
      return {
        nativeDpr,
        minDpr: Math.min(nativeDpr, 1.5),
        maxDpr: Math.min(nativeDpr, 2.0),
      };
    }
    return {
      nativeDpr,
      minDpr: Math.min(nativeDpr, 2.0),
      maxDpr: Math.min(nativeDpr, 2.5),
    };
  }

  private mergeStaticGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
    const merged = mergeGeometries(geos, false);
    for (const g of geos) {
      g.dispose();
    }
    return merged ?? new THREE.BoxGeometry(0.1, 0.1, 0.1);
  }

  private syncSceneMaterialsForEnv(useEnv: boolean) {
    if (!this.scene) return;
    this.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial && !m.userData.shared) {
          if (m.userData.origMetalness === undefined) {
            m.userData.origMetalness = m.metalness;
          }
          m.metalness = useEnv
            ? m.userData.origMetalness
            : Math.min(m.userData.origMetalness as number, 0.25);
        }
      }
    });
  }

  public setGraphicsQuality(quality: GraphicsQuality) {
    if (this.graphicsQuality === quality) return;
    this.graphicsQuality = quality;
    try {
      localStorage.setItem(this.graphicsStorageKey, quality);
    } catch {
      // ignore storage errors
    }
    this.applyGraphicsQuality(true);
  }

  public setFpsLimit(limit: FpsLimit) {
    if (this.fpsLimit === limit) return;
    this.fpsLimit = limit;
    this.lastRenderPerfTime = 0;
    try {
      localStorage.setItem(this.fpsStorageKey, String(limit));
    } catch {
      // ignore storage errors
    }
    this.showToast(
      limit === 0 ? 'Batas FPS: Maks (ikuti refresh rate)' : `Batas FPS diatur ke ${limit} FPS`
    );
    this.hudDirty = true;
    this.emitHudState();
  }

  public setTouchSensitivity(value: number) {
    const next = this.normalizeTouchSensitivity(value);
    if (this.touchSensitivity === next) return;
    this.touchSensitivity = next;
    try {
      localStorage.setItem(this.touchSensitivityStorageKey, next.toFixed(1));
    } catch {
      // ignore storage errors
    }
    this.hudDirty = true;
    this.emitHudState();
  }

  private surfaceMat(
    params: THREE.MeshStandardMaterialParameters
  ): THREE.MeshStandardMaterial | THREE.MeshLambertMaterial {
    return createSurfaceMaterial(params, this.fastShader);
  }

  private getTargetAnisotropy(): number {
    if (this.isSoftwareGl || !this.renderer) return 1;
    const cap = this.isTouchMode
      ? this.graphicsQuality === 'high'
        ? 4
        : this.graphicsQuality === 'medium'
          ? 2
          : 1
      : this.graphicsQuality === 'low'
        ? 2
        : this.graphicsQuality === 'medium'
          ? 4
          : 8;
    return Math.min(cap, this.renderer.capabilities.getMaxAnisotropy());
  }

  private freezeStaticTree(root: THREE.Object3D, skipSet?: Set<THREE.Object3D>) {
    root.updateMatrixWorld(true);
    root.traverse((obj) => {
      if (skipSet?.has(obj)) return;
      obj.matrixAutoUpdate = false;
    });
  }

  private applyGraphicsQuality(showToast = true) {
    if (!this.renderer || !this.scene) return;
    const useHigh = this.graphicsQuality === 'high' && !this.isSoftwareGl;
    const useEnv = useHigh && !this.fastShader;
    const useTrilinear =
      !this.isSoftwareGl && !this.isTouchMode && this.graphicsQuality !== 'low';
    setMobileTextureMode(!useTrilinear);

    if (useEnv) {
      if (!this.envTexture) {
        const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
        this.envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
        pmremGenerator.dispose();
      }
      this.scene.environment = this.envTexture;
    } else {
      this.scene.environment = null;
    }

    const targetAniso = this.getTargetAnisotropy();
    const minFilter = useTrilinear
      ? THREE.LinearMipmapLinearFilter
      : THREE.LinearMipmapNearestFilter;
    this.anisotropy = targetAniso;
    this.modelFactory?.updateAnisotropy(targetAniso, useTrilinear);
    if (this.checkoutRig?.conveyorTexture) {
      const tex = this.checkoutRig.conveyorTexture;
      if (tex.anisotropy !== targetAniso || tex.minFilter !== minFilter) {
        tex.anisotropy = targetAniso;
        tex.minFilter = minFilter;
        tex.needsUpdate = true;
      }
    }
    for (let i = 0; i < this.staticTextures.length; i++) {
      const tex = this.staticTextures[i];
      if (!tex.generateMipmaps) continue;
      if (tex.anisotropy !== targetAniso || tex.minFilter !== minFilter) {
        tex.anisotropy = targetAniso;
        tex.minFilter = minFilter;
        tex.needsUpdate = true;
      }
    }

    this.modelFactory?.setEnvironmentActive(useEnv);
    this.syncSceneMaterialsForEnv(useEnv);

    this.renderer.shadowMap.enabled = useHigh;
    if (this.keyLight) {
      this.keyLight.castShadow = useHigh;
    }
    this.shadowUpdateTimer = 0;
    this.renderer.shadowMap.needsUpdate = useHigh;

    if (this.fillLight) this.fillLight.visible = false;
    if (this.checkoutLight) this.checkoutLight.visible = useHigh && !this.isTouchMode;

    const { maxDpr } = this.getDprBounds();
    this.currentMaxDpr = maxDpr;
    this.forceRenderFrames = Math.max(this.forceRenderFrames, 2);

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : this.currentMaxDpr);
    this.renderer.setSize(w, h, false);

    this.updateDayLighting();
    if (showToast) {
      const label =
        this.graphicsQuality === 'low'
          ? 'Ringan (FPS Maksimal)'
          : this.graphicsQuality === 'medium'
          ? 'Seimbang (Tajam & Lancar)'
          : 'Tajam HD (Efek Penuh)';
      this.showToast(`Grafis diubah ke ${label}`);
    }
    this.hudDirty = true;
    this.emitHudState();
  }

  private initScene(): boolean {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    const isMobilePerf = this.isTouchMode;

    const renderer = this.createRendererWithFallback(isMobilePerf);
    if (!renderer) {
      return false;
    }

    this.renderer = renderer;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = this.isSoftwareGl
      ? THREE.LinearToneMapping
      : THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    const { maxDpr } = this.getDprBounds();
    this.currentMaxDpr = maxDpr;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : this.currentMaxDpr);
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = this.graphicsQuality === 'high' && !this.isSoftwareGl;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';

    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLostBound);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestoredBound);

    this.container.appendChild(this.renderer.domElement);

    this.anisotropy = this.getTargetAnisotropy();
    const useHigh = this.graphicsQuality === 'high' && !this.isSoftwareGl;
    this.modelFactory = new ModelFactory(
      this.anisotropy,
      useHigh && !this.fastShader,
      this.fastShader,
      this.isSoftwareGl || this.graphicsQuality === 'low',
      this.isTouchMode
    );

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xdbeafe);
    this.scene.fog = new THREE.Fog(0xdbeafe, 18, 48);

    const aspect = width / Math.max(1, height);
    const fov = aspect < 0.85 ? 78 : 68;
    this.camera = new THREE.PerspectiveCamera(fov, aspect, 0.08, 70);
    this.camera.rotation.order = 'YXZ';
    this.camera.position.copy(this.playerPos);
    this.camera.rotation.set(this.pitch, this.yaw, 0);

    // Held box attached to FPS camera
    this.heldBoxAnchor.position.set(0.36, -0.34, -0.58);
    this.heldBoxAnchor.rotation.set(0.12, -0.25, 0.05);
    this.camera.add(this.heldBoxAnchor);
    this.scene.add(this.camera);

    // Balanced lighting: point lights and RoomEnvironment IBL are enabled dynamically in 'high' mode
    this.hemiLight = new THREE.HemisphereLight(
      0xeef2f6,
      0x9c8b78,
      isMobilePerf ? 0.78 : 0.62
    );
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff6e3, isMobilePerf ? 1.15 : 1.08);
    this.keyLight.position.set(4, 9, 6);
    this.keyLight.castShadow = useHigh;
    const shadowRes = isMobilePerf ? 512 : 768;
    this.keyLight.shadow.mapSize.width = shadowRes;
    this.keyLight.shadow.mapSize.height = shadowRes;
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 26;
    const d = 10;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.scene.add(this.keyLight);

    this.fillLight = new THREE.PointLight(0xffeed6, 8, 18, 1.5);
    this.fillLight.position.set(-2.5, 3.1, -1.5);
    this.fillLight.visible = false;
    this.scene.add(this.fillLight);

    this.checkoutLight = new THREE.PointLight(0xfef3c7, 8, 13, 1.5);
    this.checkoutLight.position.set(3.4, 3.1, 2.5);
    this.checkoutLight.visible = useHigh && !isMobilePerf;
    this.scene.add(this.checkoutLight);

    this.applyGraphicsQuality(false);
    this.raycaster.far = 3.8;
    return true;
  }

  private getStoreZMin(): number {
    return -6.5 - this.expansionLevel * 3.25;
  }

  private updateShadowFrustum() {
    if (!this.keyLight) return;
    const d = 10 + this.expansionLevel * 2.2;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.camera.far = 26 + this.expansionLevel * 4;
    this.keyLight.shadow.camera.updateProjectionMatrix();
    this.keyLight.target.position.set(0, 0, -(this.expansionLevel * 1.6));
    this.keyLight.target.updateMatrixWorld();
  }

  private updateBackWallPropsPosition() {
    const zMin = this.getStoreZMin();
    const moveFrozenObj = (obj: THREE.Object3D | null, z: number) => {
      if (!obj) return;
      obj.position.z = z;
      obj.updateMatrix();
      obj.updateMatrixWorld(true);
    };
    moveFrozenObj(this.backWallAc, zMin + 0.24);
    moveFrozenObj(this.backWallClock, zMin + 0.13);
    moveFrozenObj(this.backWallCorkboardFrame, zMin + 0.13);
    moveFrozenObj(this.backWallCorkboard, zMin + 0.16);
    moveFrozenObj(this.backWallPoster, zMin + 0.14);
    moveFrozenObj(this.plantBL, zMin + 0.75);
    moveFrozenObj(this.plantBR, zMin + 0.65);

    if (this.plantBLCollider) {
      this.plantBLCollider.minZ = zMin + 0.35;
      this.plantBLCollider.maxZ = zMin + 1.15;
    }
  }

  private rebuildStoreStructure() {
    if (!this.scene || !this.structureFloorMat || !this.structureWallMat || !this.structureBaseboardMat || !this.structureCeilingMat || !this.structureBeamMat || !this.structureFixtureFrameMat || !this.ceilingLedMat) {
      return;
    }

    if (this.storeStructureGroup) {
      this.storeStructureGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh && !obj.geometry.userData.shared) {
          obj.geometry.dispose();
        }
      });
      this.scene.remove(this.storeStructureGroup);
      this.storeStructureGroup = null;
    }

    const zMin = this.getStoreZMin();
    const depth = 6.5 - zMin; // 13, 16.25, 19.5, 22.75
    const centerZ = (6.5 + zMin) / 2;

    if (this.structureFloorTex) {
      this.structureFloorTex.repeat.set(9, 8 * (depth / 13));
    }
    if (this.structureCeilingTex) {
      this.structureCeilingTex.repeat.set(8, 7 * (depth / 13));
    }

    const group = new THREE.Group();

    // 1. Tiled Interior Floor (15m x depth)
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(15, depth),
      this.structureFloorMat
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, centerZ);
    floor.receiveShadow = true;
    group.add(floor);

    // 2. Interior Walls merged into a single draw call (back, left, right, front left/right/header)
    const backWallGeo = new THREE.BoxGeometry(15.2, 3.6, 0.2);
    backWallGeo.translate(0, 1.8, zMin);
    const leftWallGeo = new THREE.BoxGeometry(0.2, 3.6, depth + 0.2);
    leftWallGeo.translate(-7.5, 1.8, centerZ);
    const rightWallGeo = new THREE.BoxGeometry(0.2, 3.6, depth + 0.2);
    rightWallGeo.translate(7.5, 1.8, centerZ);
    const frontLeftWallGeo = new THREE.BoxGeometry(6.2, 1.0, 0.2);
    frontLeftWallGeo.translate(-4.4, 0.5, 6.5);
    const frontRightWallGeo = new THREE.BoxGeometry(6.2, 1.0, 0.2);
    frontRightWallGeo.translate(4.4, 0.5, 6.5);
    const frontHeaderGeo = new THREE.BoxGeometry(15.2, 0.9, 0.24);
    frontHeaderGeo.translate(0, 3.15, 6.5);
    const interiorWallsMesh = new THREE.Mesh(
      this.mergeStaticGeos([
        backWallGeo,
        leftWallGeo,
        rightWallGeo,
        frontLeftWallGeo,
        frontRightWallGeo,
        frontHeaderGeo,
      ]),
      this.structureWallMat
    );
    interiorWallsMesh.receiveShadow = true;
    group.add(interiorWallsMesh);

    // 3. Merged baseboards across back, left, and right walls
    const backBase = new THREE.BoxGeometry(15.0, 0.12, 0.05);
    backBase.translate(0, 0.06, zMin + 0.12);
    const leftBase = new THREE.BoxGeometry(0.05, 0.12, depth);
    leftBase.translate(-7.38, 0.06, centerZ);
    const rightBase = new THREE.BoxGeometry(0.05, 0.12, depth);
    rightBase.translate(7.38, 0.06, centerZ);
    const baseboardsMesh = new THREE.Mesh(
      this.mergeStaticGeos([backBase, leftBase, rightBase]),
      this.structureBaseboardMat
    );
    group.add(baseboardsMesh);

    // 4. Ceiling plane
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(15.2, depth + 0.2),
      this.structureCeilingMat
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, 3.6, centerZ);
    group.add(ceiling);

    // 5. Ceiling structural wood beams (merged into 1 draw call)
    const beamGeos: THREE.BufferGeometry[] = [];
    for (let bz = 4.7; bz >= zMin + 0.9; bz -= 3.0) {
      const bg = new THREE.BoxGeometry(15.0, 0.14, 0.18);
      bg.translate(0, 3.53, bz);
      beamGeos.push(bg);
    }
    const ceilingBeamsMesh = new THREE.Mesh(
      this.mergeStaticGeos(beamGeos),
      this.structureBeamMat
    );
    group.add(ceilingBeamsMesh);

    // 6. Warm LED Luminaires merged across all store zones (0 extra dynamic PointLights for Android)
    const lightRows = [-2.5, 2.0];
    if (this.expansionLevel >= 1) lightRows.push(-8.15);
    if (this.expansionLevel >= 2) lightRows.push(-11.35);
    if (this.expansionLevel >= 3) lightRows.push(-14.7);

    const housingGeos: THREE.BufferGeometry[] = [];
    const panelGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < lightRows.length; i++) {
      const lz = lightRows[i];
      for (const lx of [-3.2, 2.2]) {
        const hg = new THREE.BoxGeometry(2.36, 0.08, 0.68);
        hg.translate(lx, 3.56, lz);
        housingGeos.push(hg);

        const pg = new THREE.BoxGeometry(2.2, 0.03, 0.54);
        pg.translate(lx, 3.52, lz);
        panelGeos.push(pg);
      }
    }
    const ledHousingMesh = new THREE.Mesh(
      this.mergeStaticGeos(housingGeos),
      this.structureFixtureFrameMat
    );
    const ledPanelMesh = new THREE.Mesh(
      this.mergeStaticGeos(panelGeos),
      this.ceilingLedMat
    );
    group.add(ledHousingMesh, ledPanelMesh);

    this.storeStructureGroup = group;
    this.scene.add(group);
    this.freezeStaticTree(group);
    this.updateBackWallPropsPosition();
    this.updateShadowFrustum();
    this.forceRenderFrames = Math.max(this.forceRenderFrames, 2);
    if (this.renderer?.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  private buildStoreEnvironment() {
    // 1. Expandable store shell materials & textures (rebuilt on expansion without recreating scene)
    const floorTex = createFloorThemeTexture(this.floorTheme, this.anisotropy);
    this.structureFloorTex = floorTex;
    this.structureFloorMat = this.surfaceMat({
      map: floorTex,
      roughness: 0.44,
      metalness: 0.03,
    });

    const wallTex = createWallThemeTexture(this.wallTheme, this.anisotropy);
    this.structureWallTex = wallTex;
    this.structureWallMat = this.surfaceMat({
      map: wallTex,
      roughness: 0.78,
    });
    this.structureBaseboardMat = this.surfaceMat({
      color: 0x292524,
      roughness: 0.6,
      metalness: 0.15,
    });

    const ceilingTex = createCeilingTexture(this.anisotropy);
    this.staticTextures.push(ceilingTex);
    this.structureCeilingTex = ceilingTex;
    this.structureCeilingMat = this.surfaceMat({ map: ceilingTex, roughness: 0.92 });
    this.structureBeamMat = this.surfaceMat({ color: 0x6b4423, roughness: 0.75 });
    this.structureFixtureFrameMat = this.surfaceMat({
      color: 0x1e293b,
      roughness: 0.4,
      metalness: 0.65,
    });
    this.ceilingLedMat = this.surfaceMat({
      color: 0xfff7ed,
      emissive: 0xfde68a,
      emissiveIntensity: 0.65,
      roughness: 0.25,
    });

    this.rebuildStoreStructure();

    // Outdoor sidewalk & road beyond entrance
    const sidewalk = new THREE.Mesh(
      new THREE.PlaneGeometry(36, 18),
      this.surfaceMat({ color: 0xcbd5e1, roughness: 0.9 })
    );
    sidewalk.rotation.x = -Math.PI / 2;
    sidewalk.position.set(0, -0.02, 15.5);
    sidewalk.receiveShadow = true;
    this.scene.add(sidewalk);
    this.freezeStaticTree(sidewalk);

    const road = new THREE.Mesh(
      new THREE.PlaneGeometry(44, 10),
      this.surfaceMat({ color: 0x475569, roughness: 0.95 })
    );
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, -0.015, 16);
    this.scene.add(road);
    this.freezeStaticTree(road);

    // Stylized outdoor trees outside front window (merged across both trees)
    const trunkGeos: THREE.BufferGeometry[] = [];
    const crown1Geos: THREE.BufferGeometry[] = [];
    const crown2Geos: THREE.BufferGeometry[] = [];
    [-6.5, 6.5].forEach((tx) => {
      const tg = new THREE.CylinderGeometry(0.18, 0.24, 1.6, 8);
      tg.translate(tx, 0.8, 9.6);
      trunkGeos.push(tg);

      const c1 = new THREE.ConeGeometry(1.1, 1.8, 7);
      c1.translate(tx, 2.1, 9.6);
      crown1Geos.push(c1);

      const c2 = new THREE.ConeGeometry(0.85, 1.4, 7);
      c2.translate(tx, 2.9, 9.6);
      crown2Geos.push(c2);
    });
    const treeTrunks = new THREE.Mesh(
      this.mergeStaticGeos(trunkGeos),
      this.surfaceMat({ color: 0x78350f, roughness: 0.9 })
    );
    const treeCrowns1 = new THREE.Mesh(
      this.mergeStaticGeos(crown1Geos),
      this.surfaceMat({ color: 0x16a34a, roughness: 0.8 })
    );
    const treeCrowns2 = new THREE.Mesh(
      this.mergeStaticGeos(crown2Geos),
      this.surfaceMat({ color: 0x22c55e, roughness: 0.8 })
    );
    this.scene.add(treeTrunks, treeCrowns1, treeCrowns2);
    this.freezeStaticTree(treeTrunks);
    this.freezeStaticTree(treeCrowns1);
    this.freezeStaticTree(treeCrowns2);

    // Rich outdoor storefront awning, planters, bench, streetlamp, road markings & neighborhood buildings
    const outdoorStorefront = this.modelFactory.createOutdoorStorefront();
    this.exteriorSignMesh = (outdoorStorefront.userData.exteriorSignMesh as THREE.Mesh) || null;
    this.scene.add(outdoorStorefront);
    this.freezeStaticTree(outdoorStorefront);

    const glassMat = this.surfaceMat({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.26,
      roughness: 0.08,
      metalness: 0.22,
      depthWrite: false,
    });
    const glassLGeo = new THREE.BoxGeometry(6.0, 1.7, 0.05);
    glassLGeo.translate(-4.4, 1.85, 6.5);
    const glassRGeo = new THREE.BoxGeometry(6.0, 1.7, 0.05);
    glassRGeo.translate(4.4, 1.85, 6.5);
    const windowGlassMesh = new THREE.Mesh(this.mergeStaticGeos([glassLGeo, glassRGeo]), glassMat);
    this.scene.add(windowGlassMesh);
    this.freezeStaticTree(windowGlassMesh);

    // Aluminum window mullions & sill trims (merged into single mesh)
    const mullionMat = this.surfaceMat({
      color: 0x334155,
      roughness: 0.35,
      metalness: 0.7,
    });
    const mullionGeos: THREE.BufferGeometry[] = [];
    [-5.4, -3.4, 3.4, 5.4].forEach((mx) => {
      const vBar = new THREE.BoxGeometry(0.08, 1.72, 0.14);
      vBar.translate(mx, 1.85, 6.5);
      mullionGeos.push(vBar);
    });
    [-4.4, 4.4].forEach((sx) => {
      const sill = new THREE.BoxGeometry(6.15, 0.07, 0.26);
      sill.translate(sx, 1.02, 6.5);
      mullionGeos.push(sill);

      const transom = new THREE.BoxGeometry(6.15, 0.07, 0.16);
      transom.translate(sx, 2.35, 6.5);
      mullionGeos.push(transom);
    });
    const mullionsMesh = new THREE.Mesh(this.mergeStaticGeos(mullionGeos), mullionMat);
    this.scene.add(mullionsMesh);
    this.freezeStaticTree(mullionsMesh);

    // Opening hours decal on front-left glass window
    const hoursTex = createWindowHoursDecalTexture(this.anisotropy);
    this.staticTextures.push(hoursTex);
    const hoursDecal = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 0.62),
      this.surfaceMat({ map: hoursTex, roughness: 0.35, side: THREE.DoubleSide })
    );
    hoursDecal.position.set(-2.2, 1.66, 6.45);
    this.scene.add(hoursDecal);
    this.freezeStaticTree(hoursDecal);

    // Entrance door frame + BUKA sign (pillars merged)
    const frameMat = this.surfaceMat({
      color: 0x15803d,
      roughness: 0.35,
      metalness: 0.3,
    });
    const pLGeo = new THREE.BoxGeometry(0.14, 2.75, 0.26);
    pLGeo.translate(-1.32, 1.375, 6.5);
    const pRGeo = new THREE.BoxGeometry(0.14, 2.75, 0.26);
    pRGeo.translate(1.32, 1.375, 6.5);
    const doorPillarsMesh = new THREE.Mesh(this.mergeStaticGeos([pLGeo, pRGeo]), frameMat);
    this.scene.add(doorPillarsMesh);
    this.freezeStaticTree(doorPillarsMesh);

    const entranceSignTex = createSignTexture(
      this.storeName,
      'Pintu Masuk & Keluar',
      '#15803d',
      '#ffffff',
      this.anisotropy
    );
    const entranceSign = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.52, 0.08),
      this.surfaceMat({ map: entranceSignTex, roughness: 0.4 })
    );
    entranceSign.position.set(0, 2.98, 6.4);
    this.entranceSignMesh = entranceSign;
    this.scene.add(entranceSign);
    this.freezeStaticTree(entranceSign);

    // Hanging Interactive BUKA / TUTUP Door Sign inside entrance right glass
    this.doorSignCanvas = document.createElement('canvas');
    this.doorSignCanvas.width = 512;
    this.doorSignCanvas.height = 256;
    drawOpenClosedSignCanvas(this.doorSignCanvas, !this.isStoreClosing);
    this.doorSignTexture = new THREE.CanvasTexture(this.doorSignCanvas);
    this.doorSignTexture.colorSpace = THREE.SRGBColorSpace;
    this.doorSignTexture.anisotropy = 1;
    this.doorSignTexture.generateMipmaps = false;
    this.doorSignTexture.minFilter = THREE.LinearFilter;
    this.doorSignTexture.magFilter = THREE.LinearFilter;

    const doorSignGroup = new THREE.Group();
    doorSignGroup.position.set(1.78, 1.56, 6.32);
    doorSignGroup.rotation.y = -0.14;

    const signBoard = new THREE.Mesh(
      new THREE.BoxGeometry(0.84, 0.46, 0.036),
      this.surfaceMat({ color: 0x1e293b, roughness: 0.45, metalness: 0.3 })
    );
    signBoard.userData = { interactType: 'door_sign' };
    doorSignGroup.add(signBoard);

    const signFaceMat = this.surfaceMat({
      map: this.doorSignTexture,
      roughness: 0.35,
    });
    const innerFace = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.41), signFaceMat);
    innerFace.position.z = -0.02;
    innerFace.rotation.y = Math.PI;
    innerFace.userData = { interactType: 'door_sign' };
    doorSignGroup.add(innerFace);

    const outerFace = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.41), signFaceMat);
    outerFace.position.z = 0.02;
    outerFace.userData = { interactType: 'door_sign' };
    doorSignGroup.add(outerFace);

    const cordMat = this.surfaceMat({ color: 0x475569, metalness: 0.5, roughness: 0.4 });
    const doorCordGeos = [-0.28, 0.28].map((cx) => {
      const g = new THREE.CylinderGeometry(0.008, 0.008, 0.42, 6);
      g.translate(cx, 0.42, 0);
      return g;
    });
    doorSignGroup.add(new THREE.Mesh(this.mergeStaticGeos(doorCordGeos), cordMat));

    this.scene.add(doorSignGroup);
    this.freezeStaticTree(doorSignGroup);
    this.interactables.push(signBoard, innerFace);

    // Hanging Aisle Directional Banner near Center Aisle
    const aisleBannerTex = createSignTexture(
      'SEMBAKO & SARAPAN',
      'Kualitas Segar · Harga Jujur',
      '#15803d',
      '#fef9c3',
      this.anisotropy
    );
    this.staticTextures.push(aisleBannerTex);
    const aisleBannerGroup = new THREE.Group();
    aisleBannerGroup.position.set(-0.9, 2.86, -1.9);
    const aisleFrame = new THREE.Mesh(
      new THREE.BoxGeometry(2.34, 0.44, 0.04),
      this.structureFixtureFrameMat
    );
    aisleBannerGroup.add(aisleFrame);
    const aisleFaceMat = this.surfaceMat({ map: aisleBannerTex, roughness: 0.4 });
    const aisleFront = new THREE.Mesh(new THREE.PlaneGeometry(2.26, 0.38), aisleFaceMat);
    aisleFront.position.z = 0.022;
    aisleBannerGroup.add(aisleFront);
    const aisleBack = new THREE.Mesh(new THREE.PlaneGeometry(2.26, 0.38), aisleFaceMat);
    aisleBack.position.z = -0.022;
    aisleBack.rotation.y = Math.PI;
    aisleBannerGroup.add(aisleBack);
    const rodGeos = [-0.95, 0.95].map((rx) => {
      const rg = new THREE.CylinderGeometry(0.012, 0.012, 0.65, 6);
      rg.translate(rx, 0.52, 0);
      return rg;
    });
    aisleBannerGroup.add(new THREE.Mesh(this.mergeStaticGeos(rodGeos), cordMat));
    this.scene.add(aisleBannerGroup);
    this.freezeStaticTree(aisleBannerGroup);

    // 3. Warehouse / Delivery Drop Zone Floor Marking + Detailed Rolling Shutter
    const zoneCanvas = document.createElement('canvas');
    zoneCanvas.width = 512;
    zoneCanvas.height = 512;
    const zctx = zoneCanvas.getContext('2d')!;
    zctx.fillStyle = '#fef3c7';
    zctx.fillRect(0, 0, 512, 512);
    zctx.strokeStyle = '#d97706';
    zctx.lineWidth = 20;
    zctx.setLineDash([28, 16]);
    zctx.strokeRect(16, 16, 480, 480);
    zctx.fillStyle = '#92400e';
    zctx.font = '700 38px "Outfit", sans-serif';
    zctx.textAlign = 'center';
    zctx.fillText('AREA GUDANG', 256, 236);
    zctx.font = '600 26px "Plus Jakarta Sans", sans-serif';
    zctx.fillText('Kotak Stok Masuk', 256, 286);

    const zoneTex = new THREE.CanvasTexture(zoneCanvas);
    zoneTex.colorSpace = THREE.SRGBColorSpace;
    zoneTex.anisotropy = this.anisotropy;
    this.staticTextures.push(zoneTex);
    const zoneFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(2.8, 2.4),
      this.surfaceMat({
        map: zoneTex,
        roughness: 0.7,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    zoneFloor.rotation.x = -Math.PI / 2;
    zoneFloor.position.set(-5.2, 0.012, 4.1);
    this.scene.add(zoneFloor);
    this.freezeStaticTree(zoneFloor);

    // Multi-part Warehouse Rolling Shutter Door on left wall
    const shutterMat = this.surfaceMat({ color: 0x64748b, roughness: 0.45, metalness: 0.55 });
    const shutterTrackMat = this.surfaceMat({ color: 0x1e293b, roughness: 0.4, metalness: 0.6 });
    const shutter = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.45, 2.0), shutterMat);
    shutter.position.set(-7.38, 1.225, 4.1);
    this.scene.add(shutter);
    this.freezeStaticTree(shutter);

    // Horizontal rolling door ribs & side rails (merged into single mesh)
    const shutterTrackGeos: THREE.BufferGeometry[] = [];
    for (let sy = 0.25; sy < 2.35; sy += 0.22) {
      const sg = new THREE.BoxGeometry(0.03, 0.05, 1.94);
      sg.translate(-7.32, sy, 4.1);
      shutterTrackGeos.push(sg);
    }
    [3.08, 5.12].forEach((tz) => {
      const rg = new THREE.BoxGeometry(0.14, 2.52, 0.08);
      rg.translate(-7.36, 1.26, tz);
      shutterTrackGeos.push(rg);
    });
    const shutterTracksMesh = new THREE.Mesh(this.mergeStaticGeos(shutterTrackGeos), shutterTrackMat);
    this.scene.add(shutterTracksMesh);
    this.freezeStaticTree(shutterTracksMesh);
    const shutterHeaderTex = createSignTexture('GUDANG STOK', 'Pintu Bongkar Muat', '#d97706', '#ffffff', this.anisotropy);
    this.staticTextures.push(shutterHeaderTex);
    const shutterHeader = new THREE.Mesh(
      new THREE.PlaneGeometry(1.6, 0.3),
      this.surfaceMat({ map: shutterHeaderTex, roughness: 0.45 })
    );
    shutterHeader.position.set(-7.35, 2.68, 4.1);
    shutterHeader.rotation.y = Math.PI / 2;
    this.scene.add(shutterHeader);
    this.freezeStaticTree(shutterHeader);

    // Fire Extinguisher (APAR) + Hand Trolley beside warehouse
    const apar = this.modelFactory.createFireExtinguisher();
    apar.position.set(-7.22, 0.72, 2.52);
    this.scene.add(apar);
    this.freezeStaticTree(apar);

    const trolley = this.modelFactory.createWarehouseTrolley();
    trolley.position.set(-6.98, 0, 1.65);
    trolley.rotation.y = Math.PI / 2;
    this.scene.add(trolley);
    this.freezeStaticTree(trolley);
    this.colliders.push({
      minX: -7.42,
      maxX: -6.54,
      minZ: 1.28,
      maxZ: 2.02,
    });

    // 4. Display Shelves (starter bays active; expansion bays purchasable in Computer)
    SHELF_BAYS.forEach((cfg) => {
      if (cfg.starterTier !== null) {
        this.installShelfUnit(cfg.index, cfg.starterTier);
      }
    });

    // 5. Checkout Counter (expanded sideways toward +X for unobstructed Cash Drawer & EDC Terminal)
    this.checkoutRig = this.modelFactory.createCheckoutCounter();
    this.checkoutRig.group.position.set(3.72, 0, 2.8);
    this.scene.add(this.checkoutRig.group);
    const checkoutSkip = new Set<THREE.Object3D>();
    this.checkoutRig.cashDrawerMesh.traverse((child) => checkoutSkip.add(child));
    this.freezeStaticTree(this.checkoutRig.group, checkoutSkip);
    this.interactables.push(
      this.checkoutRig.cashDrawerMesh,
      this.checkoutRig.cardTerminalMesh,
      this.checkoutRig.qrisStandMesh
    );
    this.colliders.push({
      minX: 3.72 - 1.78,
      maxX: 3.72 + 1.78,
      minZ: 2.8 - 0.52,
      maxZ: 2.8 + 0.52,
    });

    // 6. Computer Desk (Restock Terminal) + Swivel Chair + Corkboard
    const { group: deskGroup, monitorMesh } = this.modelFactory.createComputerDesk();
    deskGroup.position.set(5.4, 0, -5.0);
    deskGroup.rotation.y = -0.3;
    this.scene.add(deskGroup);
    this.freezeStaticTree(deskGroup);
    this.interactables.push(monitorMesh);
    this.colliders.push({
      minX: 5.4 - 0.85,
      maxX: 5.4 + 0.85,
      minZ: -5.0 - 0.52,
      maxZ: -5.0 + 0.52,
    });

    const chair = this.modelFactory.createOfficeChair();
    chair.position.set(6.55, 0, -4.62);
    chair.rotation.y = -0.75;
    this.scene.add(chair);
    this.freezeStaticTree(chair);
    this.colliders.push({ minX: 6.22, maxX: 6.88, minZ: -4.98, maxZ: -4.26 });

    // 7. Storefront & Interior Polish: Ice Cream Freezer, Basket Stack, Mats, Posters, Plants, Clock & AC
    const freezer = this.modelFactory.createIceCreamFreezer();
    freezer.position.set(6.92, 0, -1.1);
    freezer.rotation.y = -Math.PI / 2;
    this.scene.add(freezer);
    this.freezeStaticTree(freezer);
    this.colliders.push({ minX: 6.44, maxX: 7.45, minZ: -2.18, maxZ: -0.02 });

    const basketStack = this.modelFactory.createBasketStack();
    basketStack.position.set(-1.75, 0, 5.88);
    this.scene.add(basketStack);
    this.freezeStaticTree(basketStack);
    this.colliders.push({ minX: -2.05, maxX: -1.45, minZ: 5.58, maxZ: 6.18 });

    // Corner potted plants (back corner plants follow expanded back wall)
    const plantBL = this.modelFactory.createIndoorPlant('tall');
    plantBL.position.set(-6.72, 0, -5.75);
    this.scene.add(plantBL);
    this.freezeStaticTree(plantBL);
    this.plantBL = plantBL;
    this.plantBLCollider = { minX: -7.1, maxX: -6.34, minZ: -6.15, maxZ: -5.35 };
    this.colliders.push(this.plantBLCollider);

    const plantFR = this.modelFactory.createIndoorPlant('tall');
    plantFR.position.set(6.78, 0, 5.75);
    this.scene.add(plantFR);
    this.freezeStaticTree(plantFR);
    this.colliders.push({ minX: 6.4, maxX: 7.16, minZ: 5.35, maxZ: 6.15 });

    const plantBR = this.modelFactory.createIndoorPlant('medium');
    plantBR.position.set(6.82, 0, -5.85);
    this.scene.add(plantBR);
    this.freezeStaticTree(plantBR);
    this.plantBR = plantBR;

    // Welcome mat inside front entrance + anti-fatigue mat behind checkout + queue floor stickers
    const welcomeMatTex = createWelcomeMatTexture(this.anisotropy);
    this.staticTextures.push(welcomeMatTex);
    const welcomeMat = new THREE.Mesh(
      new THREE.PlaneGeometry(1.85, 0.92),
      this.surfaceMat({
        map: welcomeMatTex,
        roughness: 0.92,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    welcomeMat.rotation.x = -Math.PI / 2;
    welcomeMat.position.set(0, 0.014, 5.65);
    this.scene.add(welcomeMat);
    this.freezeStaticTree(welcomeMat);

    const cashierMat = new THREE.Mesh(
      new THREE.PlaneGeometry(2.55, 0.76),
      this.surfaceMat({
        color: 0x1e293b,
        roughness: 0.95,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    cashierMat.rotation.x = -Math.PI / 2;
    cashierMat.position.set(3.95, 0.013, 3.82);
    this.scene.add(cashierMat);
    this.freezeStaticTree(cashierMat);

    const queueDecalTex = createQueueDecalTexture(this.anisotropy);
    this.staticTextures.push(queueDecalTex);
    const queueDecalMat = this.surfaceMat({
      map: queueDecalTex,
      transparent: true,
      roughness: 0.6,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    [1.55, 0.45].forEach((qz) => {
      const decal = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.68), queueDecalMat);
      decal.rotation.x = -Math.PI / 2;
      decal.position.set(2.9, 0.014, qz);
      this.scene.add(decal);
      this.freezeStaticTree(decal);
    });

    // Wall-mounted Split AC + Analog Clock + Corkboard + Promo Posters
    const ac = this.modelFactory.createAcUnit();
    ac.position.set(0.15, 2.98, -6.26);
    this.scene.add(ac);
    this.freezeStaticTree(ac);
    this.backWallAc = ac;

    const clock = this.modelFactory.createWallClock();
    clock.group.position.set(2.55, 2.6, -6.37);
    this.scene.add(clock.group);
    this.clockHourHand = clock.hourHand;
    this.clockMinuteHand = clock.minuteHand;
    const clockSkip = new Set<THREE.Object3D>();
    clock.hourHand.traverse((c) => clockSkip.add(c));
    clock.minuteHand.traverse((c) => clockSkip.add(c));
    this.freezeStaticTree(clock.group, clockSkip);
    this.backWallClock = clock.group;

    const frameBoardMat = this.surfaceMat({ color: 0x78350f, roughness: 0.65 });
    const corkboardFrame = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.84, 0.05), frameBoardMat);
    corkboardFrame.position.set(5.4, 2.42, -6.37);
    this.scene.add(corkboardFrame);
    this.freezeStaticTree(corkboardFrame);
    this.backWallCorkboardFrame = corkboardFrame;

    const corkboardTex = createCorkboardTexture(this.anisotropy);
    this.staticTextures.push(corkboardTex);
    const corkboard = new THREE.Mesh(
      new THREE.PlaneGeometry(1.22, 0.74),
      this.surfaceMat({ map: corkboardTex, roughness: 0.85 })
    );
    corkboard.position.set(5.4, 2.42, -6.34);
    this.scene.add(corkboard);
    this.freezeStaticTree(corkboard);
    this.backWallCorkboard = corkboard;

    const posterDefs = [
      {
        isBackWall: true,
        x: -0.35,
        y: 1.88,
        z: -6.36,
        rotY: 0,
        badge: 'PROMO PAGI',
        title: 'SUSU & ROTI',
        subtitle: 'Segar Setiap Hari',
        accent: '#15803d',
        bg: '#f0fdf4',
      },
      {
        isBackWall: false,
        x: 7.36,
        y: 1.9,
        z: 1.45,
        rotY: -Math.PI / 2,
        badge: 'HEMAT',
        title: 'KOPI PILIHAN',
        subtitle: 'Aroma Nusantara',
        accent: '#b45309',
        bg: '#fffbeb',
      },
      {
        isBackWall: false,
        x: 7.36,
        y: 1.9,
        z: -3.45,
        rotY: -Math.PI / 2,
        badge: 'BARU!',
        title: 'ES KRIM DINGIN',
        subtitle: 'Manis & Menyegarkan',
        accent: '#0284c7',
        bg: '#f0f9ff',
      },
    ];
    const posterBorderMat = this.surfaceMat({ color: 0x1e293b, roughness: 0.4, metalness: 0.3 });
    posterDefs.forEach((p) => {
      const pGroup = new THREE.Group();
      pGroup.position.set(p.x, p.y, p.z);
      pGroup.rotation.y = p.rotY;

      const backing = new THREE.Mesh(new THREE.BoxGeometry(0.84, 1.1, 0.03), posterBorderMat);
      pGroup.add(backing);

      const posterTex = createPromoPosterTexture(p.badge, p.title, p.subtitle, p.accent, p.bg, this.anisotropy);
      this.staticTextures.push(posterTex);
      const face = new THREE.Mesh(
        new THREE.PlaneGeometry(0.76, 1.02),
        this.surfaceMat({
          map: posterTex,
          roughness: 0.45,
        })
      );
      face.position.z = 0.017;
      pGroup.add(face);
      this.scene.add(pGroup);
      this.freezeStaticTree(pGroup);
      if (p.isBackWall) {
        this.backWallPoster = pGroup;
      }
    });
  }

  private installShelfUnit(bayIndex: number, tier: ShelfTier): InstalledShelfEntity {
    const cfg = SHELF_BAYS[bayIndex];
    this.removeShelfUnit(bayIndex);

    let group: THREE.Group;
    let slots: ShelfSlotRef[];
    let height: number;
    let width: number;
    let depth: number;
    let doorPivot: THREE.Group | undefined;
    let doorHitMesh: THREE.Mesh | undefined;
    let doorPivotRight: THREE.Group | undefined;
    let doorHitMeshRight: THREE.Mesh | undefined;

    if (cfg.category === 'fridge') {
      const builtFridge = this.modelFactory.createFridgeUnit(bayIndex, tier);
      group = builtFridge.group;
      slots = builtFridge.slots;
      height = builtFridge.height;
      width = builtFridge.width;
      depth = builtFridge.depth;
      doorPivot = builtFridge.doorPivot;
      doorHitMesh = builtFridge.doorHitMesh;
      doorPivotRight = builtFridge.doorPivotRight;
      doorHitMeshRight = builtFridge.doorHitMeshRight;
    } else {
      const built =
        cfg.category === 'fruit'
          ? this.modelFactory.createFruitShelfUnit(bayIndex, tier)
          : this.modelFactory.createShelfUnit(bayIndex, tier);
      group = built.group;
      slots = built.slots;
      height = built.height;
      width = built.width;
      depth = built.depth;
    }

    const layout = this.getShelfLayout(bayIndex);
    group.position.set(layout.x, 0, layout.z);
    group.rotation.y = layout.rotY;

    const shelfDef = getShelfCatalog(cfg.category)[tier];
    const signTex = createSignTexture(
      cfg.label,
      `${shelfDef.shortName} · ${shelfDef.badge}`,
      shelfDef.accentHex,
      '#ffffff',
      this.anisotropy
    );
    this.staticTextures.push(signTex);
    const signMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(
        cfg.category === 'fridge' ? (tier >= 2 ? 1.28 : 1.14) : 1.78,
        cfg.category === 'fridge' ? 0.22 : 0.26
      ),
      this.surfaceMat({ map: signTex, roughness: 0.4 })
    );
    signMesh.position.set(
      0,
      cfg.category === 'fruit' ? height + 0.12 : height + 0.14,
      cfg.category === 'fruit' ? -depth / 2 + 0.14 : 0.37
    );
    group.add(signMesh);

    this.scene.add(group);
    if (doorPivot || doorPivotRight) {
      const doorSkip = new Set<THREE.Object3D>();
      doorPivot?.traverse((c) => doorSkip.add(c));
      doorPivotRight?.traverse((c) => doorSkip.add(c));
      this.freezeStaticTree(group, doorSkip);
      doorPivot?.updateMatrixWorld(true);
      doorPivotRight?.updateMatrixWorld(true);
    } else {
      this.freezeStaticTree(group);
    }

    slots.forEach((s) => {
      this.shelfSlots.push(s);
      this.shelfSlotLookup.set(s.shelfIndex * 32 + s.slotIndex, s);
      this.interactables.push(s.hitMesh, s.priceTagMesh);
    });
    if (doorHitMesh) {
      this.interactables.push(doorHitMesh);
    }
    if (doorHitMeshRight) {
      this.interactables.push(doorHitMeshRight);
    }

    const collider = this.computeShelfCollider(
      layout.x,
      layout.z,
      layout.rotY,
      cfg.category,
      tier
    );
    this.colliders.push(collider);

    const entity: InstalledShelfEntity = {
      bayIndex,
      category: cfg.category,
      tier,
      group,
      signMesh,
      slots,
      collider,
      doorPivot,
      doorHitMesh,
      doorPivotRight,
      doorHitMeshRight,
      doorOpen: cfg.category === 'fridge' ? false : undefined,
      doorAngle: cfg.category === 'fridge' ? 0 : undefined,
      customerOpenTimer: cfg.category === 'fridge' ? 0 : undefined,
      lastSlotVisible: cfg.category === 'fridge' ? false : undefined,
    };
    this.installedShelves.push(entity);
    this.inventoryHudDirty = true;
    return entity;
  }

  private removeShelfUnit(bayIndex: number) {
    const idx = this.installedShelves.findIndex((s) => s.bayIndex === bayIndex);
    if (idx === -1) return;
    const existing = this.installedShelves[idx];

    existing.slots.forEach((slot) => {
      const slotIdx = this.shelfSlots.indexOf(slot);
      if (slotIdx !== -1) this.shelfSlots.splice(slotIdx, 1);
      this.shelfSlotLookup.delete(slot.shelfIndex * 32 + slot.slotIndex);
      const hitIdx = this.interactables.indexOf(slot.hitMesh);
      if (hitIdx !== -1) this.interactables.splice(hitIdx, 1);
      const tagIdx = this.interactables.indexOf(slot.priceTagMesh);
      if (tagIdx !== -1) this.interactables.splice(tagIdx, 1);
    });
    if (existing.doorHitMesh) {
      const doorHitIdx = this.interactables.indexOf(existing.doorHitMesh);
      if (doorHitIdx !== -1) this.interactables.splice(doorHitIdx, 1);
    }
    if (existing.doorHitMeshRight) {
      const doorHitRightIdx = this.interactables.indexOf(existing.doorHitMeshRight);
      if (doorHitRightIdx !== -1) this.interactables.splice(doorHitRightIdx, 1);
    }

    const signMat = existing.signMesh.material as
      | THREE.MeshStandardMaterial
      | THREE.MeshLambertMaterial;
    if (signMat.map) {
      const texIdx = this.staticTextures.indexOf(signMat.map);
      if (texIdx !== -1) this.staticTextures.splice(texIdx, 1);
      signMat.map.dispose();
    }

    this.scene.remove(existing.group);
    this.disposeEphemeralObject(existing.group);

    const colIdx = this.colliders.indexOf(existing.collider);
    if (colIdx !== -1) this.colliders.splice(colIdx, 1);

    this.installedShelves.splice(idx, 1);
    this.productInstancesDirty = true;
    this.inventoryHudDirty = true;
  }

  private findNextWarehouseCratePos(
    extraOccupied?: { x: number; y: number; z: number }[]
  ): { x: number; y: number; z: number; rotY: number } {
    let slotIdx = 0;
    let autoX = -5.9;
    let autoY = 0;
    let autoZ = 3.45;
    let autoRotY = 0;
    while (slotIdx < 36) {
      const col = slotIdx % 3;
      const row = Math.floor(slotIdx / 3) % 3;
      const stackY = Math.floor(slotIdx / 9) * 0.38;
      const cx = -5.9 + col * 0.72;
      const cz = 3.45 + row * 0.65;
      const occupiedInScene = this.crates.some(
        (c) =>
          Math.abs(c.group.position.x - cx) < 0.35 &&
          Math.abs(c.group.position.z - cz) < 0.35 &&
          Math.abs(c.group.position.y - stackY) < 0.2
      );
      const occupiedInExtra =
        extraOccupied?.some(
          (p) =>
            Math.abs(p.x - cx) < 0.35 &&
            Math.abs(p.z - cz) < 0.35 &&
            Math.abs(p.y - stackY) < 0.2
        ) ?? false;
      if (!occupiedInScene && !occupiedInExtra) {
        autoX = cx;
        autoY = stackY;
        autoZ = cz;
        autoRotY = ((slotIdx * 37) % 14 - 7) * 0.02;
        break;
      }
      slotIdx++;
    }
    if (slotIdx >= 36) {
      const totalCount = this.crates.length + (extraOccupied?.length ?? 0);
      autoX = -5.9 + (totalCount % 3) * 0.72;
      autoY = Math.floor(totalCount / 9) * 0.38;
      autoZ = 3.45 + (Math.floor(totalCount / 3) % 3) * 0.65;
    }
    return { x: autoX, y: autoY, z: autoZ, rotY: autoRotY };
  }

  public spawnCrate(
    productId: ProductId,
    options?: { id?: string; count?: number; x?: number; y?: number; z?: number; rotY?: number }
  ) {
    const def = PRODUCTS[productId];
    const count = options?.count ?? def.itemsPerBox;
    const group = this.modelFactory.createCrateMesh(productId, count, true);

    const auto = options?.x === undefined ? this.findNextWarehouseCratePos() : null;
    const x = options?.x ?? auto!.x;
    const y = options?.y ?? auto!.y;
    const z = options?.z ?? auto!.z;
    group.position.set(x, y, z);
    group.rotation.y = options?.rotY ?? auto?.rotY ?? 0;

    const id = options?.id ?? `crate_${this.nextCrateId++}`;
    const hitMesh = new THREE.Mesh(
      this.modelFactory.getCrateHitGeo(),
      this.modelFactory.getHiddenHitMat()
    );
    hitMesh.position.y = 0.24;
    hitMesh.userData = { interactType: 'crate', crateId: id };
    group.add(hitMesh);

    this.scene.add(group);
    this.freezeStaticTree(group);
    this.interactables.push(hitMesh);

    this.crates.push({
      id,
      productId,
      count,
      maxCount: def.itemsPerBox,
      group,
      hitMesh,
    });
    this.productInstancesDirty = true;
    this.inventoryHudDirty = true;
    this.hudDirty = true;
  }

  private refreshCrateVisual(_crate: CrateEntity) {
    this.productInstancesDirty = true;
  }

  private placeItemOnSlot(slot: ShelfSlotRef, productId: ProductId, amount = 1): boolean {
    if (!canPlaceProductInShelfCategory(productId, slot.category)) {
      return false;
    }
    if (slot.productId && slot.productId !== productId && slot.count > 0) {
      return false;
    }
    if (slot.count >= slot.maxCount) return false;

    slot.productId = productId;
    const added = Math.min(amount, slot.maxCount - slot.count);
    slot.count += added;
    this.productInstancesDirty = true;
    this.inventoryHudDirty = true;

    this.refreshSlotPriceTag(slot);
    this.hudDirty = true;
    return true;
  }

  private removeOneItemFromSlot(slot: ShelfSlotRef): ProductId | null {
    if (!slot.productId || slot.count <= 0) return null;
    const pid = slot.productId;
    slot.count--;
    if (slot.count === 0) {
      slot.productId = null;
    }
    this.productInstancesDirty = true;
    this.inventoryHudDirty = true;
    this.refreshSlotPriceTag(slot);
    this.hudDirty = true;
    return pid;
  }

  private refreshSlotPriceTag(slot: ShelfSlotRef) {
    const prod = slot.productId ? PRODUCTS[slot.productId] : null;
    const price = slot.productId ? this.prices[slot.productId] : 0;
    this.modelFactory.updatePriceTagSlot(
      slot.atlasCellIndex,
      prod,
      price,
      slot.count,
      slot.maxCount
    );
  }

  private getOrCreateProductInstancedMesh(
    key: string,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    neededCount: number,
    hasColor: boolean,
    hasUvRect: boolean
  ): THREE.InstancedMesh {
    const existing = this.productInstancedMeshes.get(key);
    const existingUvAttr = geo.getAttribute('aLabelUvRect') as THREE.InstancedBufferAttribute | undefined;
    if (
      existing &&
      existing.instanceMatrix.count >= neededCount &&
      Boolean(existing.instanceColor) === hasColor &&
      Boolean(existingUvAttr) === hasUvRect
    ) {
      return existing;
    }
    if (existing) {
      this.scene.remove(existing);
      existing.dispose();
    }
    const capacity = Math.max(64, Math.ceil(neededCount * 1.5));
    if (hasUvRect) {
      const uvAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      uvAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aLabelUvRect', uvAttr);
    }
    const mesh = new THREE.InstancedMesh(geo, mat, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (hasColor) {
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    mesh.frustumCulled = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.count = 0;
    this.scene.add(mesh);
    this.productInstancedMeshes.set(key, mesh);
    return mesh;
  }

  private rebuildProductInstances() {
    this.productInstanceBuckets.forEach((bucket) => {
      bucket.count = 0;
    });

    const pushMatrix = (productId: ProductId, mat4: THREE.Matrix4) => {
      const templates = this.modelFactory.getProductPartTemplates(productId);
      const elems = mat4.elements;
      for (let t = 0; t < templates.length; t++) {
        const tpl = templates[t];
        const hasColor = tpl.colorHex !== undefined;
        const hasUvRect = tpl.labelUvRect !== undefined;
        let bucket = this.productInstanceBuckets.get(tpl.key);
        if (!bucket) {
          const initialCap = 32;
          bucket = {
            geo: tpl.geo,
            mat: tpl.mat,
            matrices: new Float32Array(initialCap * 16),
            colors: hasColor ? new Float32Array(initialCap * 3) : null,
            uvRects: hasUvRect ? new Float32Array(initialCap * 4) : null,
            capacity: initialCap,
            count: 0,
          };
          this.productInstanceBuckets.set(tpl.key, bucket);
        }
        if (bucket.count >= bucket.capacity) {
          const nextCap = bucket.capacity * 2;
          const nextMats = new Float32Array(nextCap * 16);
          nextMats.set(bucket.matrices);
          bucket.matrices = nextMats;
          if (bucket.colors) {
            const nextCols = new Float32Array(nextCap * 3);
            nextCols.set(bucket.colors);
            bucket.colors = nextCols;
          }
          if (bucket.uvRects) {
            const nextUvs = new Float32Array(nextCap * 4);
            nextUvs.set(bucket.uvRects);
            bucket.uvRects = nextUvs;
          }
          bucket.capacity = nextCap;
        }
        const offset = bucket.count * 16;
        bucket.matrices.set(elems, offset);
        if (hasColor && bucket.colors) {
          _instColor.setHex(tpl.colorHex!);
          const cOffset = bucket.count * 3;
          bucket.colors[cOffset] = _instColor.r;
          bucket.colors[cOffset + 1] = _instColor.g;
          bucket.colors[cOffset + 2] = _instColor.b;
        }
        if (hasUvRect && bucket.uvRects && tpl.labelUvRect) {
          const uOffset = bucket.count * 4;
          bucket.uvRects[uOffset] = tpl.labelUvRect[0];
          bucket.uvRects[uOffset + 1] = tpl.labelUvRect[1];
          bucket.uvRects[uOffset + 2] = tpl.labelUvRect[2];
          bucket.uvRects[uOffset + 3] = tpl.labelUvRect[3];
        }
        bucket.count += 1;
      }
    };

    for (let s = 0; s < this.shelfSlots.length; s++) {
      const slot = this.shelfSlots[s];
      if (!slot.productId || slot.count <= 0) continue;
      slot.group.getWorldQuaternion(_instQuat);
      _instScale.setScalar(0.9);
      const itemCount = Math.min(slot.count, slot.itemAnchors.length);
      for (let i = 0; i < itemCount; i++) {
        _instPos.copy(slot.itemAnchors[i]).applyMatrix4(slot.group.matrixWorld);
        _instMatrix.compose(_instPos, _instQuat, _instScale);
        pushMatrix(slot.productId, _instMatrix);
      }
    }

    for (let c = 0; c < this.crates.length; c++) {
      const crate = this.crates[c];
      if (crate.count <= 0) continue;
      crate.group.getWorldQuaternion(_instQuat);
      _instScale.setScalar(0.8);
      const maxDisplay = Math.min(crate.count, 6);
      for (let i = 0; i < maxDisplay; i++) {
        const col = i % 3;
        const row = Math.floor(i / 3);
        _instLocalOffset.set((col - 1) * 0.15, 0.03, (row - 0.5) * 0.15);
        _instPos.copy(_instLocalOffset).applyMatrix4(crate.group.matrixWorld);
        _instMatrix.compose(_instPos, _instQuat, _instScale);
        pushMatrix(crate.productId, _instMatrix);
      }
    }

    this.productInstanceBuckets.forEach((bucket, key) => {
      if (bucket.count === 0) {
        const existing = this.productInstancedMeshes.get(key);
        if (existing) {
          existing.count = 0;
          existing.visible = false;
        }
        return;
      }
      const hasColor = bucket.colors !== null;
      const hasUvRect = bucket.uvRects !== null;
      const mesh = this.getOrCreateProductInstancedMesh(
        key,
        bucket.geo,
        bucket.mat,
        bucket.count,
        hasColor,
        hasUvRect
      );
      (mesh.instanceMatrix.array as Float32Array).set(
        bucket.matrices.subarray(0, bucket.count * 16)
      );
      if (hasColor && bucket.colors && mesh.instanceColor) {
        (mesh.instanceColor.array as Float32Array).set(
          bucket.colors.subarray(0, bucket.count * 3)
        );
        mesh.instanceColor.needsUpdate = true;
      }
      if (hasUvRect && bucket.uvRects) {
        const uvAttr = mesh.geometry.getAttribute('aLabelUvRect') as
          | THREE.InstancedBufferAttribute
          | undefined;
        if (uvAttr) {
          (uvAttr.array as Float32Array).set(
            bucket.uvRects.subarray(0, bucket.count * 4)
          );
          uvAttr.needsUpdate = true;
        }
      }
      mesh.count = bucket.count;
      mesh.visible = true;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    });

    this.productInstancesDirty = false;
  }

  private updateHeldBoxVisual() {
    if (!this.heldBox) {
      while (this.heldBoxAnchor.children.length > 0) {
        const child = this.heldBoxAnchor.children[0];
        this.heldBoxAnchor.remove(child);
        this.disposeEphemeralObject(child);
      }
      this.heldBoxVisual = null;
      this.heldBoxVisualProductId = null;
      return;
    }

    const visibleCount = Math.min(this.heldBox.count, 6);
    if (this.heldBoxVisual && this.heldBoxVisualProductId === this.heldBox.productId) {
      const itemsGroup = this.heldBoxVisual.getObjectByName('crateItems');
      if (itemsGroup) {
        for (let i = 0; i < itemsGroup.children.length; i++) {
          itemsGroup.children[i].visible = i < visibleCount;
        }
      }
      return;
    }

    while (this.heldBoxAnchor.children.length > 0) {
      const child = this.heldBoxAnchor.children[0];
      this.heldBoxAnchor.remove(child);
      this.disposeEphemeralObject(child);
    }

    const visual = this.modelFactory.createCrateMesh(this.heldBox.productId, 6, false);
    visual.scale.setScalar(0.58);
    visual.children.forEach((c) => {
      if (c instanceof THREE.Mesh && c.material instanceof THREE.MeshBasicMaterial && c.material.transparent) {
        c.visible = false;
      }
    });
    const itemsGroup = visual.getObjectByName('crateItems');
    if (itemsGroup) {
      for (let i = 0; i < itemsGroup.children.length; i++) {
        itemsGroup.children[i].visible = i < visibleCount;
      }
    }
    this.heldBoxAnchor.add(visual);
    this.heldBoxVisual = visual;
    this.heldBoxVisualProductId = this.heldBox.productId;
  }

  private handleBeforeUnloadBound = () => {
    if (this.hasStarted) {
      this.saveProgressSync();
    }
  };

  private bindEvents() {
    window.addEventListener('resize', this.handleResizeBound);
    window.visualViewport?.addEventListener('resize', this.handleResizeBound);
    document.addEventListener('fullscreenchange', this.handleResizeBound);
    document.addEventListener('webkitfullscreenchange', this.handleResizeBound);
    window.addEventListener('keydown', this.handleKeyDownBound);
    window.addEventListener('keyup', this.handleKeyUpBound);
    window.addEventListener('mousemove', this.handleMouseMoveBound);
    window.addEventListener('mouseup', this.handleMouseUpBound);
    window.addEventListener('blur', this.handleBlurBound);
    window.addEventListener('beforeunload', this.handleBeforeUnloadBound);
    document.addEventListener('visibilitychange', this.handleVisibilityChangeBound);
    this.renderer.domElement.addEventListener('mousedown', this.handleMouseDownBound);
    this.renderer.domElement.addEventListener('touchstart', this.handleTouchStartBound, { passive: true });
    this.renderer.domElement.addEventListener('touchmove', this.handleTouchMoveBound, { passive: true });
    this.renderer.domElement.addEventListener('touchend', this.handleTouchEndBound, { passive: true });
    this.renderer.domElement.addEventListener('touchcancel', this.handleTouchEndBound, { passive: true });
    this.renderer.domElement.addEventListener('contextmenu', this.handleContextMenuBound);
    document.addEventListener('pointerlockchange', this.handlePointerLockChangeBound);
    document.addEventListener('pointerlockerror', this.handlePointerLockErrorBound);
  }

  private clearInputs() {
    this.keys = {};
    this.touchMoveX = 0;
    this.touchMoveZ = 0;
    this.playerVelX = 0;
    this.playerVelZ = 0;
    this.isDraggingLook = false;
    this.activeLookTouchId = null;
  }

  private onVisibilityChange() {
    if (document.hidden) {
      this.clearInputs();
      if (this.hasStarted) {
        this.saveProgressSync();
      }
    } else {
      this.lastTime = performance.now();
      this.lastRenderPerfTime = 0;
    }
  }

  private disposeEphemeralObject(root: THREE.Object3D) {
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (!obj.geometry.userData.shared) {
          obj.geometry.dispose();
        }
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => {
            if (!m.userData.shared) m.dispose();
          });
        } else if (!obj.material.userData.shared) {
          obj.material.dispose();
        }
      } else if (obj instanceof THREE.Sprite) {
        obj.material.dispose();
      }
    });
  }

  private cancelPendingSave() {
    if (!this.savePendingTimer) return;
    if (this.saveUsingIdle && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(this.savePendingTimer);
    } else {
      clearTimeout(this.savePendingTimer);
    }
    this.savePendingTimer = 0;
  }

  public saveProgress() {
    if (this.coopClient?.getRole() === 'guest') return;
    this.saveDirty = true;
    if (this.savePendingTimer) return;
    const flushWhenIdle = () => {
      this.savePendingTimer = 0;
      if (this.disposed) return;
      if (this.isTouchMode && this.activeLookTouchId !== null && this.lookTouchMoved) {
        this.saveUsingIdle = false;
        this.savePendingTimer = window.setTimeout(flushWhenIdle, 350);
        return;
      }
      this.saveProgressSync();
    };
    if (typeof window.requestIdleCallback === 'function') {
      this.saveUsingIdle = true;
      this.savePendingTimer = window.requestIdleCallback(flushWhenIdle, { timeout: 2500 });
    } else {
      this.saveUsingIdle = false;
      this.savePendingTimer = window.setTimeout(flushWhenIdle, 500);
    }
  }

  private getShelfLayout(bayIndex: number): ShelfLayoutTransform {
    const custom = this.shelfLayouts[bayIndex];
    if (custom && Number.isFinite(custom.x) && Number.isFinite(custom.z) && Number.isFinite(custom.rotY)) {
      return custom;
    }
    const cfg = SHELF_BAYS[bayIndex];
    return cfg ? { x: cfg.x, z: cfg.z, rotY: cfg.rotY } : { x: 0, z: 0, rotY: 0 };
  }

  private getShelfDimensions(category: ShelfCategory, tier: ShelfTier) {
    if (category === 'fridge') {
      return {
        width: tier === 1 ? 1.16 : tier === 2 ? 1.32 : 1.34,
        height: tier === 3 ? 2.08 : 1.95,
        depth: 0.74,
      };
    }
    if (category === 'fruit') {
      return {
        width: tier === 1 ? 2.5 : tier === 2 ? 3.08 : 3.65,
        height: 1.48,
        depth: 0.82,
      };
    }
    return {
      width: 3.2,
      height: tier >= 2 ? 1.95 : 1.56,
      depth: 0.72,
    };
  }

  private computeShelfCollider(
    x: number,
    z: number,
    rotY: number,
    category: ShelfCategory,
    tier: ShelfTier
  ): AABB {
    const { width, depth } = this.getShelfDimensions(category, tier);
    const absCos = Math.abs(Math.cos(rotY));
    const absSin = Math.abs(Math.sin(rotY));
    const halfW = width / 2 + 0.05;
    const halfD = depth / 2 + 0.06;
    const halfX = absCos * halfW + absSin * halfD;
    const halfZ = absSin * halfW + absCos * halfD;
    return {
      minX: x - halfX,
      maxX: x + halfX,
      minZ: z - halfZ,
      maxZ: z + halfZ,
    };
  }

  private getAmbianceBonus(): number {
    return computeCustomizationRatingBonus(
      this.floorTheme,
      this.wallTheme,
      this.activeDecorations
    );
  }

  private getEffectiveRating(): number {
    return THREE.MathUtils.clamp(
      Math.round((this.storeRating + this.getAmbianceBonus()) * 10) / 10,
      1.0,
      5.0
    );
  }

  private applyStoreBrandingVisuals() {
    if (this.entranceSignMesh) {
      const mat = this.entranceSignMesh.material as
        | THREE.MeshStandardMaterial
        | THREE.MeshLambertMaterial;
      const oldTex = mat.map;
      const nextTex = createSignTexture(
        this.storeName,
        'Pintu Masuk & Keluar',
        '#15803d',
        '#ffffff',
        this.anisotropy
      );
      mat.map = nextTex;
      mat.needsUpdate = true;
      oldTex?.dispose();
    }
    if (this.exteriorSignMesh) {
      const mat = this.exteriorSignMesh.material as
        | THREE.MeshStandardMaterial
        | THREE.MeshLambertMaterial;
      const oldTex = mat.map;
      const nextTex = createExteriorStoreSignTexture(this.storeName, this.anisotropy);
      mat.map = nextTex;
      mat.needsUpdate = true;
      oldTex?.dispose();
    }
    if (this.checkoutRig) {
      this.refreshPosScreen();
    }
    this.forceRenderFrames = Math.max(this.forceRenderFrames, 2);
  }

  private applyFloorThemeVisual() {
    if (!this.structureFloorMat) return;
    const zMin = this.getStoreZMin();
    const depth = 6.5 - zMin;
    const oldTex = this.structureFloorTex;
    const nextTex = createFloorThemeTexture(
      this.floorTheme,
      this.anisotropy,
      9,
      8 * (depth / 13)
    );
    this.structureFloorTex = nextTex;
    this.structureFloorMat.map = nextTex;
    this.structureFloorMat.needsUpdate = true;
    oldTex?.dispose();
    this.forceRenderFrames = Math.max(this.forceRenderFrames, 2);
  }

  private applyWallThemeVisual() {
    if (!this.structureWallMat) return;
    const oldTex = this.structureWallTex;
    const nextTex = createWallThemeTexture(this.wallTheme, this.anisotropy);
    this.structureWallTex = nextTex;
    this.structureWallMat.map = nextTex;
    this.structureWallMat.needsUpdate = true;
    oldTex?.dispose();
    this.forceRenderFrames = Math.max(this.forceRenderFrames, 2);
  }

  private syncDecorationsVisuals() {
    const activeSet = new Set<DecorationId>(this.activeDecorations);
    // Remove inactive decorations
    Array.from(this.decorationGroups.entries()).forEach(([id, grp]) => {
      if (!activeSet.has(id)) {
        this.scene.remove(grp);
        this.disposeEphemeralObject(grp);
        this.decorationGroups.delete(id);
      }
    });
    // Add newly activated decorations
    activeSet.forEach((id) => {
      if (!this.decorationGroups.has(id)) {
        const grp = this.modelFactory.createDecorationUnit(id);
        this.scene.add(grp);
        this.freezeStaticTree(grp);
        this.decorationGroups.set(id, grp);
      }
    });

    // Manage fixed collider for customer_lounge floor bench
    const wantsLoungeCollider = activeSet.has('customer_lounge');
    if (wantsLoungeCollider && !this.customerLoungeCollider) {
      this.customerLoungeCollider = {
        minX: 3.45,
        maxX: 5.25,
        minZ: 5.56,
        maxZ: 6.24,
      };
      this.colliders.push(this.customerLoungeCollider);
    } else if (!wantsLoungeCollider && this.customerLoungeCollider) {
      const idx = this.colliders.indexOf(this.customerLoungeCollider);
      if (idx !== -1) this.colliders.splice(idx, 1);
      this.customerLoungeCollider = null;
    }

    this.forceRenderFrames = Math.max(this.forceRenderFrames, 2);
  }

  private getSlotStorageKey(slot: SaveSlotId): string {
    return `toko_segar_3d_save_slot_${slot}_v1`;
  }

  private loadActiveSaveSlot(): SaveSlotId {
    try {
      const saved = Number(localStorage.getItem(this.activeSlotStorageKey));
      if (saved === 1 || saved === 2 || saved === 3) return saved;
    } catch {
      // ignore storage errors
    }
    return 1;
  }

  private migrateLegacySaveIfNeeded() {
    try {
      const slot1Key = this.getSlotStorageKey(1);
      if (localStorage.getItem(slot1Key) === null) {
        const legacy = localStorage.getItem(this.legacyStorageKey);
        if (legacy !== null) {
          localStorage.setItem(slot1Key, legacy);
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  private readSaveSlotSummaries(): SaveSlotSummary[] {
    return SAVE_SLOTS.map((slot) => {
      try {
        const raw = localStorage.getItem(this.getSlotStorageKey(slot));
        if (raw) {
          const data = JSON.parse(raw) as Partial<SavedStoreState>;
          if (data && data.version === 1 && typeof data.balance === 'number') {
            const storeXp =
              typeof data.storeXp === 'number' && Number.isFinite(data.storeXp)
                ? Math.max(0, Math.floor(data.storeXp))
                : 0;
            return {
              slot,
              hasProgress: true,
              storeName: sanitizeStoreName(data.storeName || DEFAULT_STORE_NAME),
              day: typeof data.day === 'number' && data.day >= 1 ? data.day : 1,
              balance: Math.max(0, data.balance),
              storeLevel: getStoreLevelProgress(storeXp).level,
              updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : null,
            };
          }
        }
      } catch {
        // ignore invalid/unreadable slot
      }
      return {
        slot,
        hasProgress: false,
        storeName: DEFAULT_STORE_NAME,
        day: 1,
        balance: 500000,
        storeLevel: 1,
        updatedAt: null,
      };
    });
  }

  public saveProgressSync() {
    this.cancelPendingSave();
    if (this.coopClient?.getRole() === 'guest') return;
    this.saveDirty = false;
    try {
      const payload: SavedStoreState = {
        version: 1,
        updatedAt: Date.now(),
        fruitBalanceVersion: 2,
        drinkBalanceVersion: 1,
        expansionLevel: this.expansionLevel,
        storeName: this.storeName,
        floorTheme: this.floorTheme,
        wallTheme: this.wallTheme,
        unlockedFloorThemes: [...this.unlockedFloorThemes],
        unlockedWallThemes: [...this.unlockedWallThemes],
        ownedDecorations: [...this.ownedDecorations],
        activeDecorations: [...this.activeDecorations],
        shelfLayouts: this.shelfLayouts.map((l) => ({ x: l.x, z: l.z, rotY: l.rotY })),
        balance: this.balance,
        day: this.day,
        dailyEvent: this.dailyEvent,
        minuteOfDay: this.minuteOfDay,
        isStoreClosing: this.isStoreClosing,
        storeRating: this.storeRating,
        storeXp: this.storeXp,
        unlockedLicenses: [...this.unlockedLicenses],
        hiredStaff: this.hiredStaff.map((s) => ({ ...s })),
        dayRevenue: this.dayRevenue,
        dayExpenses: this.dayExpenses,
        dayOperatingCost: this.dayOperatingCost,
        dayOperatingCostCharged: this.dayOperatingCostCharged,
        dayStaffWages: this.dayStaffWages,
        dayCustomersServed: this.dayCustomersServed,
        dayItemsSold: this.dayItemsSold,
        dayProductSales: { ...this.dayProductSales },
        salesHistory: this.salesHistory.map((rec) => ({
          ...rec,
          productSales: { ...rec.productSales },
        })),
        prices: { ...this.prices },
        marketPrices: { ...this.marketPrices },
        wholesalePrices: { ...this.wholesalePrices },
        shelfTiers: SHELF_BAYS.map(
          (b) => this.installedShelves.find((s) => s.bayIndex === b.index)?.tier ?? null
        ),
        shelfSlots: this.shelfSlots.map((s) => ({
          shelfIndex: s.shelfIndex,
          slotIndex: s.slotIndex,
          productId: s.productId,
          count: s.count,
        })),
        crates: this.crates.map((c) => ({
          productId: c.productId,
          count: c.count,
          x: c.group.position.x,
          y: c.group.position.y,
          z: c.group.position.z,
          rotY: c.group.rotation.y,
        })),
        heldBox: this.heldBox ? { ...this.heldBox } : null,
      };
      localStorage.setItem(this.getSlotStorageKey(this.activeSaveSlot), JSON.stringify(payload));
      this.hasSavedProgress = true;
      this.saveSlotsDirty = true;
      this.hudDirty = true;
    } catch {
      // Ignore storage quota or private mode failures
    }
  }

  private loadProgress(): boolean {
    try {
      const raw = localStorage.getItem(this.getSlotStorageKey(this.activeSaveSlot));
      if (!raw) return false;
      const data = JSON.parse(raw) as Partial<SavedStoreState>;
      if (!data || data.version !== 1 || typeof data.balance !== 'number') {
        return false;
      }

      const savedExp = data.expansionLevel;
      this.expansionLevel =
        savedExp === 1 || savedExp === 2 || savedExp === 3 ? savedExp : 0;
      this.rebuildStoreStructure();

      this.balance = Math.max(0, data.balance);
      this.day = typeof data.day === 'number' && data.day >= 1 ? data.day : 1;
      this.dailyEvent = isValidDailyEventId(data.dailyEvent) ? data.dailyEvent : 'normal';
      this.minuteOfDay =
        typeof data.minuteOfDay === 'number'
          ? THREE.MathUtils.clamp(data.minuteOfDay, 480, this.closeMinute)
          : 480;
      this.isStoreClosing = Boolean(data.isStoreClosing) || this.minuteOfDay >= this.closeMinute;
      this.storeRating =
        typeof data.storeRating === 'number'
          ? THREE.MathUtils.clamp(data.storeRating, 1.0, 5.0)
          : 4.2;
      this.storeXp =
        typeof data.storeXp === 'number' && Number.isFinite(data.storeXp)
          ? Math.max(0, Math.floor(data.storeXp))
          : (this.day - 1) * 140;

      const licenseSet = new Set<LicenseId>(['starter']);
      if (Array.isArray(data.unlockedLicenses)) {
        data.unlockedLicenses.forEach((id) => {
          if (id in LICENSE_BY_ID) licenseSet.add(id);
        });
      }
      this.unlockedLicenses = Array.from(licenseSet);

      const seenStaff = new Set<WarehouseStaffId>();
      this.hiredStaff = [];
      if (Array.isArray(data.hiredStaff)) {
        data.hiredStaff.forEach((s) => {
          if (s && s.id in WAREHOUSE_STAFF_BY_ID && !seenStaff.has(s.id)) {
            seenStaff.add(s.id);
            this.hiredStaff.push({ id: s.id, active: Boolean(s.active) });
          }
        });
      }

      this.dayRevenue = typeof data.dayRevenue === 'number' ? data.dayRevenue : 0;
      this.dayExpenses = typeof data.dayExpenses === 'number' ? data.dayExpenses : 0;
      this.dayOperatingCost =
        typeof data.dayOperatingCost === 'number' ? data.dayOperatingCost : 0;
      this.dayOperatingCostCharged = Boolean(data.dayOperatingCostCharged);
      this.dayStaffWages = typeof data.dayStaffWages === 'number' ? data.dayStaffWages : 0;
      this.dayCustomersServed =
        typeof data.dayCustomersServed === 'number' ? data.dayCustomersServed : 0;
      this.dayItemsSold = typeof data.dayItemsSold === 'number' ? data.dayItemsSold : 0;

      this.dayProductSales = createEmptyProductCounts();
      if (data.dayProductSales) {
        PRODUCT_LIST.forEach((def) => {
          const val = data.dayProductSales?.[def.id];
          if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
            this.dayProductSales[def.id] = Math.floor(val);
          }
        });
      }

      this.salesHistory = [];
      if (Array.isArray(data.salesHistory)) {
        this.salesHistory = data.salesHistory
          .filter((rec) => rec && typeof rec.day === 'number' && rec.day >= 1)
          .map((rec) => {
            const productSales = createEmptyProductCounts();
            if (rec.productSales) {
              PRODUCT_LIST.forEach((def) => {
                const val = rec.productSales?.[def.id];
                if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
                  productSales[def.id] = Math.floor(val);
                }
              });
            }
            return {
              day: Math.floor(rec.day),
              dailyEvent: isValidDailyEventId(rec.dailyEvent) ? rec.dailyEvent : undefined,
              revenue: typeof rec.revenue === 'number' ? rec.revenue : 0,
              expenses: typeof rec.expenses === 'number' ? rec.expenses : 0,
              operatingCost: typeof rec.operatingCost === 'number' ? rec.operatingCost : 0,
              staffWages: typeof rec.staffWages === 'number' ? rec.staffWages : 0,
              netProfit: typeof rec.netProfit === 'number' ? rec.netProfit : 0,
              customersServed: typeof rec.customersServed === 'number' ? rec.customersServed : 0,
              itemsSold: typeof rec.itemsSold === 'number' ? rec.itemsSold : 0,
              productSales,
            };
          })
          .slice(-14);
      }
      this.salesHistoryDirty = true;

      if (data.prices) {
        PRODUCT_LIST.forEach((def) => {
          const val = data.prices?.[def.id];
          if (typeof val === 'number' && Number.isFinite(val)) {
            this.prices[def.id] = THREE.MathUtils.clamp(val, def.minPrice, def.maxPrice);
          }
        });
      }

      if (data.marketPrices) {
        PRODUCT_LIST.forEach((def) => {
          const val = data.marketPrices?.[def.id];
          if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
            this.marketPrices[def.id] = THREE.MathUtils.clamp(val, def.minPrice, def.maxPrice);
          } else {
            this.marketPrices[def.id] = def.basePrice;
          }
        });
      }

      if (data.wholesalePrices) {
        PRODUCT_LIST.forEach((def) => {
          const val = data.wholesalePrices?.[def.id];
          if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
            this.wholesalePrices[def.id] = val;
          } else {
            this.wholesalePrices[def.id] = def.wholesaleBoxPrice;
          }
        });
      }

      if (!data.wholesalePrices || !data.marketPrices) {
        this.rollDailyMarketAndWholesalePrices(false);
      } else {
        // Migrate pre-rebalance save price tables so tighter margins apply immediately
        const needsRebalance = PRODUCT_LIST.some(
          (def) => (this.wholesalePrices[def.id] ?? def.wholesaleBoxPrice) < def.wholesaleBoxPrice * 0.90
        );
        const needsFruitBalance = (data.fruitBalanceVersion ?? 0) < 2;
        const needsDrinkBalance = (data.drinkBalanceVersion ?? 0) < 1;
        if (needsRebalance) {
          PRODUCT_LIST.forEach((def) => {
            this.prices[def.id] = def.basePrice;
            this.marketPrices[def.id] = def.basePrice;
            this.wholesalePrices[def.id] = def.wholesaleBoxPrice;
          });
          this.rollDailyMarketAndWholesalePrices(false);
        } else {
          if (needsFruitBalance) {
            PRODUCT_LIST.forEach((def) => {
              if (def.category !== 'fruit') return;
              this.prices[def.id] = def.basePrice;
              this.marketPrices[def.id] = def.basePrice;
              this.wholesalePrices[def.id] = def.wholesaleBoxPrice;
            });
          }
          if (needsDrinkBalance) {
            PRODUCT_LIST.forEach((def) => {
              if (def.category !== 'fridge') return;
              this.prices[def.id] = def.basePrice;
              this.marketPrices[def.id] = def.basePrice;
              this.wholesalePrices[def.id] = def.wholesaleBoxPrice;
            });
          }
        }
      }
      this.pricesHudDirty = true;
      this.productSalesHudDirty = true;

      this.storeName = sanitizeStoreName(data.storeName || DEFAULT_STORE_NAME);
      const floorSet = new Set<FloorThemeId>(['terrazzo_klasik']);
      if (Array.isArray(data.unlockedFloorThemes)) {
        data.unlockedFloorThemes.forEach((id) => {
          if (id in FLOOR_THEME_BY_ID) floorSet.add(id);
        });
      }
      this.unlockedFloorThemes = Array.from(floorSet);
      this.floorTheme =
        data.floorTheme && this.unlockedFloorThemes.includes(data.floorTheme)
          ? data.floorTheme
          : 'terrazzo_klasik';

      const wallSet = new Set<WallThemeId>(['sage_klasik']);
      if (Array.isArray(data.unlockedWallThemes)) {
        data.unlockedWallThemes.forEach((id) => {
          if (id in WALL_THEME_BY_ID) wallSet.add(id);
        });
      }
      this.unlockedWallThemes = Array.from(wallSet);
      this.wallTheme =
        data.wallTheme && this.unlockedWallThemes.includes(data.wallTheme)
          ? data.wallTheme
          : 'sage_klasik';

      const ownedDecoSet = new Set<DecorationId>();
      if (Array.isArray(data.ownedDecorations)) {
        data.ownedDecorations.forEach((id) => {
          if (id in STORE_DECORATION_BY_ID) ownedDecoSet.add(id);
        });
      }
      this.ownedDecorations = Array.from(ownedDecoSet);
      this.activeDecorations = Array.isArray(data.activeDecorations)
        ? data.activeDecorations.filter((id) => ownedDecoSet.has(id))
        : [];

      this.shelfLayouts = SHELF_BAYS.map((cfg, idx) => {
        const saved = data.shelfLayouts?.[idx];
        if (
          saved &&
          typeof saved.x === 'number' &&
          Number.isFinite(saved.x) &&
          typeof saved.z === 'number' &&
          Number.isFinite(saved.z) &&
          typeof saved.rotY === 'number' &&
          Number.isFinite(saved.rotY)
        ) {
          return { x: saved.x, z: saved.z, rotY: saved.rotY };
        }
        return { x: cfg.x, z: cfg.z, rotY: cfg.rotY };
      });

      this.applyFloorThemeVisual();
      this.applyWallThemeVisual();
      this.applyStoreBrandingVisuals();
      this.syncDecorationsVisuals();

      if (Array.isArray(data.shelfTiers)) {
        const isUntouchedLegacyStarterSave =
          this.day === 1 &&
          this.dayRevenue === 0 &&
          this.dayExpenses === 0 &&
          !data.heldBox &&
          (!Array.isArray(data.crates) || data.crates.length === 0) &&
          (!Array.isArray(data.shelfSlots) ||
            data.shelfSlots.every((s) => !s || s.count <= 0)) &&
          [0, 1, 2, 6, 9].every((idx) => data.shelfTiers?.[idx] === 1) &&
          data.shelfTiers.every((t, idx) =>
            [0, 1, 2, 6, 9].includes(idx) ? t === 1 : t == null
          );

        SHELF_BAYS.forEach((cfg) => {
          const savedTier = data.shelfTiers?.[cfg.index];
          const validTier: ShelfTier | null = isUntouchedLegacyStarterSave
            ? cfg.starterTier
            : savedTier === 1 || savedTier === 2 || savedTier === 3
              ? savedTier
              : savedTier === undefined
                ? cfg.starterTier
                : null;
          if (validTier !== null) {
            this.installShelfUnit(cfg.index, validTier);
          } else {
            this.removeShelfUnit(cfg.index);
          }
        });
      }

      if (Array.isArray(data.shelfSlots)) {
        const incompatibleSaved: { productId: ProductId; count: number }[] = [];
        data.shelfSlots.forEach((savedSlot) => {
          const slot = this.findSlot(savedSlot.shelfIndex, savedSlot.slotIndex);
          if (
            slot &&
            savedSlot.productId &&
            savedSlot.productId in PRODUCTS &&
            savedSlot.count > 0
          ) {
            if (canPlaceProductInShelfCategory(savedSlot.productId, slot.category)) {
              this.placeItemOnSlot(slot, savedSlot.productId, savedSlot.count);
            } else {
              incompatibleSaved.push({
                productId: savedSlot.productId,
                count: savedSlot.count,
              });
            }
          }
        });

        // Migrate drinks previously saved on general shelves into open fridge slots or warehouse crates
        incompatibleSaved.forEach((item) => {
          let remaining = item.count;
          for (const targetSlot of this.shelfSlots) {
            if (remaining <= 0) break;
            if (!canPlaceProductInShelfCategory(item.productId, targetSlot.category)) continue;
            if (
              targetSlot.productId &&
              targetSlot.productId !== item.productId &&
              targetSlot.count > 0
            ) {
              continue;
            }
            const space = targetSlot.maxCount - targetSlot.count;
            if (space <= 0) continue;
            const toPlace = Math.min(remaining, space);
            if (this.placeItemOnSlot(targetSlot, item.productId, toPlace)) {
              remaining -= toPlace;
            }
          }
          if (remaining > 0) {
            this.spawnCrate(item.productId, { count: remaining });
          }
        });
      }

      if (Array.isArray(data.crates)) {
        data.crates.forEach((savedCrate) => {
          if (savedCrate.productId in PRODUCTS && savedCrate.count > 0) {
            this.spawnCrate(savedCrate.productId, {
              count: savedCrate.count,
              x: savedCrate.x,
              y: savedCrate.y,
              z: savedCrate.z,
              rotY: savedCrate.rotY,
            });
          }
        });
      }

      if (data.heldBox && data.heldBox.productId in PRODUCTS && data.heldBox.count > 0) {
        this.heldBox = {
          productId: data.heldBox.productId,
          count: data.heldBox.count,
          maxCount: PRODUCTS[data.heldBox.productId].itemsPerBox,
        };
        this.updateHeldBoxVisual();
      }

      // Legacy save compatibility: auto-unlock any license for products already owned in shelves/crates
      if (!Array.isArray(data.unlockedLicenses)) {
        const autoSet = new Set<LicenseId>(this.unlockedLicenses);
        let maxReqLevel = 1;
        this.shelfSlots.forEach((slot) => {
          if (slot.productId && slot.count > 0) {
            const lic = PRODUCT_TO_LICENSE[slot.productId];
            if (lic) {
              autoSet.add(lic);
              maxReqLevel = Math.max(maxReqLevel, LICENSE_BY_ID[lic].requiredLevel);
            }
          }
        });
        this.crates.forEach((c) => {
          const lic = PRODUCT_TO_LICENSE[c.productId];
          if (lic) {
            autoSet.add(lic);
            maxReqLevel = Math.max(maxReqLevel, LICENSE_BY_ID[lic].requiredLevel);
          }
        });
        if (this.heldBox) {
          const lic = PRODUCT_TO_LICENSE[this.heldBox.productId];
          if (lic) {
            autoSet.add(lic);
            maxReqLevel = Math.max(maxReqLevel, LICENSE_BY_ID[lic].requiredLevel);
          }
        }
        this.unlockedLicenses = Array.from(autoSet);
        this.storeXp = Math.max(this.storeXp, getXpThresholdForLevel(maxReqLevel));
      }

      this.syncWarehouseStaffEntities();

      this.forceRenderFrames = Math.max(this.forceRenderFrames, 2);
      this.hasSavedProgress = true;
      return true;
    } catch {
      return false;
    }
  }

  public openPauseMenu() {
    if (!this.hasStarted || this.activeModal === 'summary') return;
    soundFX.playClick();
    this.clearInputs();
    if (this.coopClient.getRole() !== 'guest') {
      this.saveProgressSync();
    }
    this.activeModal = 'paused';
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.hudDirty = true;
    this.emitHudState();
  }

  private clearWorldToFreshDefaults() {
    // Clear active checkout items
    this.beltItems.forEach((item) => {
      this.checkoutRig.group.remove(item.mesh);
      this.disposeEphemeralObject(item.mesh);
      const idx = this.interactables.indexOf(item.hitMesh);
      if (idx !== -1) this.interactables.splice(idx, 1);
    });
    this.beltItems = [];
    this.activeCustomer = null;

    // Clear all NPC customers
    this.customers.forEach((cust) => {
      this.releaseCustomerParts(cust.parts);
    });
    this.customers = [];

    // Reset shelves, custom layout, branding, themes & decorations
    this.cancelMovingShelf();
    this.storeName = DEFAULT_STORE_NAME;
    this.floorTheme = 'terrazzo_klasik';
    this.wallTheme = 'sage_klasik';
    this.unlockedFloorThemes = ['terrazzo_klasik'];
    this.unlockedWallThemes = ['sage_klasik'];
    this.ownedDecorations = [];
    this.activeDecorations = [];
    this.shelfLayouts = SHELF_BAYS.map((cfg) => ({
      x: cfg.x,
      z: cfg.z,
      rotY: cfg.rotY,
    }));
    this.applyFloorThemeVisual();
    this.applyWallThemeVisual();
    this.applyStoreBrandingVisuals();
    this.syncDecorationsVisuals();

    // Reset shelves back to starter Tier-1 units
    SHELF_BAYS.forEach((cfg) => {
      if (cfg.starterTier !== null) {
        this.installShelfUnit(cfg.index, cfg.starterTier);
      } else {
        this.removeShelfUnit(cfg.index);
      }
    });

    // Clear all crates
    this.crates.forEach((crate) => {
      this.scene.remove(crate.group);
      this.disposeEphemeralObject(crate.group);
      const idx = this.interactables.indexOf(crate.hitMesh);
      if (idx !== -1) this.interactables.splice(idx, 1);
    });
    this.crates = [];
    this.productInstancesDirty = true;
    this.inventoryHudDirty = true;

    // Clear held box
    this.heldBox = null;
    this.updateHeldBoxVisual();

    // Reset economy, expansion, levels, licenses, staff, prices, time, and player position
    this.clearWarehouseStaffEntities();
    this.hiredStaff = [];
    this.storeXp = 0;
    this.unlockedLicenses = ['starter'];
    this.expansionLevel = 0;
    this.rebuildStoreStructure();
    this.balance = 500000;
    this.day = 1;
    this.dailyEvent = 'normal';
    this.minuteOfDay = 480;
    this.isStoreClosing = false;
    this.timeScale = 1;
    this.dayRevenue = 0;
    this.dayExpenses = 0;
    this.dayOperatingCost = 0;
    this.dayOperatingCostCharged = false;
    this.dayStaffWages = 0;
    this.dayCustomersServed = 0;
    this.dayItemsSold = 0;
    this.dayProductSales = createEmptyProductCounts();
    this.salesHistory = [];
    this.salesHistoryDirty = true;
    this.daySummary = null;
    this.storeRating = 4.2;
    this.customerSpawnTimer = 4;

    PRODUCT_LIST.forEach((def) => {
      this.prices[def.id] = def.basePrice;
      this.marketPrices[def.id] = def.basePrice;
      this.wholesalePrices[def.id] = def.wholesaleBoxPrice;
    });
    this.pricesHudDirty = true;
    this.productSalesHudDirty = true;

    this.playerPos.set(0.4, 1.65, 3.8);
    this.yaw = 0;
    this.pitch = -0.05;
    this.targetYaw = 0;
    this.targetPitch = -0.05;
    this.camera.position.copy(this.playerPos);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
  }

  public switchSaveSlot(slot: SaveSlotId) {
    if (slot === this.activeSaveSlot) return;
    if (this.coopClient.isActiveCoop()) {
      soundFX.playError();
      this.showToast('Keluar dari room Co-op dulu untuk ganti slot.');
      return;
    }
    if (this.hasSavedProgress || this.hasStarted) {
      this.saveProgressSync();
    }
    this.activeSaveSlot = slot;
    try {
      localStorage.setItem(this.activeSlotStorageKey, String(slot));
    } catch {
      // ignore storage errors
    }
    this.hasSavedProgress = false;
    this.clearWorldToFreshDefaults();
    if (!this.loadProgress()) {
      this.rollDailyMarketAndWholesalePrices(false);
    }
    this.updateDayLighting();
    this.refreshPosScreen();
    this.refreshDoorSign();
    if (this.clockHourHand && this.clockMinuteHand) {
      const hours = (this.minuteOfDay / 60) % 12;
      const mins = this.minuteOfDay % 60;
      this.clockHourHand.rotation.z = -(hours / 12) * Math.PI * 2;
      this.clockMinuteHand.rotation.z = -(mins / 60) * Math.PI * 2;
    }
    if (this.productInstancesDirty) {
      this.rebuildProductInstances();
    }
    this.modelFactory.flushPriceAtlas(this.renderer);
    soundFX.playClick();
    this.saveSlotsDirty = true;
    this.hudDirty = true;
    this.emitHudState();
  }

  public deleteSaveSlot(slot: SaveSlotId) {
    if (this.coopClient.isActiveCoop() && slot === this.activeSaveSlot) {
      soundFX.playError();
      this.showToast('Keluar dari room Co-op dulu sebelum menghapus slot ini.');
      return;
    }
    try {
      localStorage.removeItem(this.getSlotStorageKey(slot));
      if (slot === 1) {
        localStorage.removeItem(this.legacyStorageKey);
      }
    } catch {
      // ignore
    }
    if (slot === this.activeSaveSlot) {
      this.hasSavedProgress = false;
      this.clearWorldToFreshDefaults();
      this.rollDailyMarketAndWholesalePrices(false);
      this.updateDayLighting();
      this.refreshPosScreen();
      this.refreshDoorSign();
      if (this.productInstancesDirty) {
        this.rebuildProductInstances();
      }
      this.modelFactory.flushPriceAtlas(this.renderer);
    }
    soundFX.playClick();
    this.saveSlotsDirty = true;
    this.showToast(`Slot ${slot} berhasil dikosongkan.`);
    this.hudDirty = true;
    this.emitHudState();
  }

  public resetStore() {
    if (this.coopClient.isActiveCoop()) {
      this.coopClient.leaveRoom();
      this.clearRemotePlayers();
      this.coopPlayersList = [];
      this.coopConnected = false;
    }
    try {
      localStorage.removeItem(this.getSlotStorageKey(this.activeSaveSlot));
      if (this.activeSaveSlot === 1) {
        localStorage.removeItem(this.legacyStorageKey);
      }
    } catch {
      // ignore
    }

    this.hasSavedProgress = false;
    this.clearWorldToFreshDefaults();
    this.rollDailyMarketAndWholesalePrices(false);

    this.updateDayLighting();
    this.refreshPosScreen();
    this.refreshDoorSign();
    this.saveProgressSync();

    this.activeModal = 'none';
    this.requestLock();
    soundFX.playDoorChime();
    this.showToast(`Slot ${this.activeSaveSlot} direset! Memulai ulang dari Hari ke-1.`);
    this.saveSlotsDirty = true;
    this.hudDirty = true;
    this.emitHudState();
  }

  public startGame() {
    this.hasStarted = true;
    this.activeModal = 'none';
    if (!this.hasSavedProgress) {
      this.saveProgressSync();
    }
    soundFX.unlock();
    if (!this.isTouchMode) {
      this.requestLock();
    }
    soundFX.playClick();
    this.hudDirty = true;
    this.emitHudState();
  }

  public hostCoopGame(playerName: string): Promise<{ ok: boolean; error?: string }> {
    return new Promise((resolve) => {
      if (this.pendingCoopCallbacks?.onError) {
        this.pendingCoopCallbacks.onError('Koneksi room sebelumnya dibatalkan.');
      }
      this.pendingCoopCallbacks = {
        onJoined: () => {
          this.pendingCoopCallbacks = null;
          this.hasStarted = true;
          this.activeModal = 'none';
          this.saveProgressSync();
          soundFX.unlock();
          if (!this.isTouchMode) {
            this.requestLock();
          }
          soundFX.playDoorChime();
          this.hudDirty = true;
          this.emitHudState();
          resolve({ ok: true });
        },
        onError: (msg) => {
          this.pendingCoopCallbacks = null;
          resolve({ ok: false, error: msg });
        },
      };
      this.coopClient.createRoom(playerName, this.buildCoopStoreSnapshot());
    });
  }

  public joinCoopGame(roomCode: string, playerName: string): Promise<{ ok: boolean; error?: string }> {
    const cleanCode = roomCode.trim().toUpperCase();
    if (cleanCode.length < 4) {
      return Promise.resolve({ ok: false, error: 'Masukkan kode room yang valid (contoh: AB12C).' });
    }
    return new Promise((resolve) => {
      if (this.pendingCoopCallbacks?.onError) {
        this.pendingCoopCallbacks.onError('Koneksi room sebelumnya dibatalkan.');
      }
      this.pendingCoopCallbacks = {
        onJoined: () => {
          this.pendingCoopCallbacks = null;
          this.hasStarted = true;
          this.activeModal = 'none';
          soundFX.unlock();
          if (!this.isTouchMode) {
            this.requestLock();
          }
          soundFX.playDoorChime();
          this.hudDirty = true;
          this.emitHudState();
          resolve({ ok: true });
        },
        onError: (msg) => {
          this.pendingCoopCallbacks = null;
          resolve({ ok: false, error: msg });
        },
      };
      this.coopClient.joinRoom(cleanCode, playerName);
    });
  }

  public leaveCoopToSolo() {
    if (!this.coopClient.isActiveCoop()) return;
    const wasGuest = this.coopClient.getRole() === 'guest';
    this.coopClient.leaveRoom();
    this.clearRemotePlayers();
    this.coopPlayersList = [];
    this.coopConnected = false;

    if (wasGuest) {
      // Restore local solo store progress cleanly when a guest leaves a teammate's room
      this.clearWarehouseStaffEntities();
      this.hiredStaff = [];
      this.beltItems.forEach((item) => {
        this.checkoutRig.group.remove(item.mesh);
        this.disposeEphemeralObject(item.mesh);
        const idx = this.interactables.indexOf(item.hitMesh);
        if (idx !== -1) this.interactables.splice(idx, 1);
      });
      this.beltItems = [];
      this.activeCustomer = null;
      this.customers.forEach((cust) => {
        this.releaseCustomerParts(cust.parts);
      });
      this.customers = [];
      this.crates.forEach((crate) => {
        this.scene.remove(crate.group);
        this.disposeEphemeralObject(crate.group);
        const idx = this.interactables.indexOf(crate.hitMesh);
        if (idx !== -1) this.interactables.splice(idx, 1);
      });
      this.crates = [];
      this.productInstancesDirty = true;
      this.inventoryHudDirty = true;
      this.heldBox = null;
      this.updateHeldBoxVisual();
      this.cancelMovingShelf();

      this.storeName = DEFAULT_STORE_NAME;
      this.floorTheme = 'terrazzo_klasik';
      this.wallTheme = 'sage_klasik';
      this.unlockedFloorThemes = ['terrazzo_klasik'];
      this.unlockedWallThemes = ['sage_klasik'];
      this.ownedDecorations = [];
      this.activeDecorations = [];
      this.shelfLayouts = SHELF_BAYS.map((cfg) => ({
        x: cfg.x,
        z: cfg.z,
        rotY: cfg.rotY,
      }));
      this.applyFloorThemeVisual();
      this.applyWallThemeVisual();
      this.applyStoreBrandingVisuals();
      this.syncDecorationsVisuals();

      SHELF_BAYS.forEach((cfg) => {
        if (cfg.starterTier !== null) {
          this.installShelfUnit(cfg.index, cfg.starterTier);
        } else {
          this.removeShelfUnit(cfg.index);
        }
      });

      if (!this.loadProgress()) {
        this.balance = 500000;
        this.day = 1;
        this.minuteOfDay = 480;
        this.isStoreClosing = false;
        this.timeScale = 1;
        this.dayRevenue = 0;
        this.dayExpenses = 0;
        this.dayOperatingCost = 0;
        this.dayOperatingCostCharged = false;
        this.dayStaffWages = 0;
        this.dayCustomersServed = 0;
        this.dayItemsSold = 0;
        this.dayProductSales = createEmptyProductCounts();
        this.salesHistory = [];
        this.salesHistoryDirty = true;
        this.daySummary = null;
        this.storeRating = 4.2;
        this.storeXp = 0;
        this.unlockedLicenses = ['starter'];
        this.hiredStaff = [];
        this.rollDailyMarketAndWholesalePrices(false);
        this.pricesHudDirty = true;
        this.productSalesHudDirty = true;
      }
      this.updateDayLighting();
      this.refreshDoorSign();
      this.refreshPosScreen();
    } else {
      this.saveProgress();
    }

    this.hasStarted = false;
    this.activeModal = 'none';
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.showToast('Keluar dari room Co-op.');
    this.hudDirty = true;
    this.emitHudState();
  }

  public returnToLobby() {
    if (this.coopClient.isActiveCoop()) {
      this.leaveCoopToSolo();
      return;
    }
    this.clearInputs();
    if (this.hasStarted) {
      this.saveProgressSync();
    }
    this.hasStarted = false;
    this.activeModal = 'none';
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.hudDirty = true;
    this.emitHudState();
  }

  public setTouchMove(x: number, z: number) {
    this.touchMoveX = THREE.MathUtils.clamp(x, -1, 1);
    this.touchMoveZ = THREE.MathUtils.clamp(z, -1, 1);
  }

  public triggerPrimaryAction() {
    if (!this.hasStarted || this.activeModal !== 'none') return;
    soundFX.unlock();
    this.handlePrimaryAction();
  }

  public triggerSecondaryAction() {
    if (!this.hasStarted || this.activeModal !== 'none') return;
    soundFX.unlock();
    this.handleInteractSecondary();
  }

  public triggerDropBox() {
    if (!this.hasStarted || this.activeModal !== 'none') return;
    soundFX.unlock();
    this.dropHeldBox();
  }

  public triggerTakeFromShelf() {
    if (!this.hasStarted || this.activeModal !== 'none') return;
    soundFX.unlock();
    this.handleTakeFromShelf();
  }

  public requestLock() {
    if (this.isTouchMode || !this.pointerLockSupported) return;
    try {
      const promise = this.renderer.domElement.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (promise && typeof promise.catch === 'function') {
        promise.catch(() => {
          this.pointerLockSupported = false;
        });
      }
    } catch {
      this.pointerLockSupported = false;
    }
  }

  public closeModal(relock = true) {
    this.activeModal = 'none';
    this.editingPriceProduct = null;
    if (relock && this.hasStarted && !this.isTouchMode) {
      this.requestLock();
    }
    this.hudDirty = true;
    this.emitHudState();
  }

  public orderBox(productId: ProductId): boolean {
    if (!isProductUnlocked(productId, this.unlockedLicenses)) {
      const licId = PRODUCT_TO_LICENSE[productId];
      const licName = licId ? LICENSE_BY_ID[licId].name : 'Lisensi Produk';
      soundFX.playError();
      this.showToast(`Produk terkunci! Beli ${licName} di tab Lisensi.`);
      return false;
    }
    const cost = this.wholesalePrices[productId] ?? PRODUCTS[productId].wholesaleBoxPrice;
    if (this.balance < cost) {
      soundFX.playError();
      this.showToast('Saldo tidak cukup untuk memesan stok ini!');
      return false;
    }
    if (this.coopClient.isActiveCoop()) {
      const pos = this.findNextWarehouseCratePos();
      this.coopClient.sendAction({
        kind: 'order_box',
        productId,
        x: pos.x,
        y: pos.y,
        z: pos.z,
        rotY: pos.rotY,
      });
      return true;
    }
    this.balance -= cost;
    this.dayExpenses += cost;
    this.spawnCrate(productId);
    soundFX.playPop();
    this.saveProgress();
    const cat = PRODUCTS[productId].category;
    const hasCategoryShelf = this.installedShelves.some((s) => s.category === cat);
    const toastMsg = hasCategoryShelf
      ? `Kotak ${PRODUCTS[productId].shortName} tiba di Area Gudang!`
      : cat === 'fridge'
        ? `Kotak ${PRODUCTS[productId].shortName} tiba di Gudang! Beli Kulkas di tab Rak & Letak untuk memajangnya.`
        : cat === 'fruit'
          ? `Kotak ${PRODUCTS[productId].shortName} tiba di Gudang! Beli Rak Buah di tab Rak & Letak untuk memajangnya.`
          : `Kotak ${PRODUCTS[productId].shortName} tiba di Area Gudang!`;
    this.showToast(toastMsg);
    this.hudDirty = true;
    this.emitHudState();
    return true;
  }

  public orderBoxes(items: { productId: ProductId; quantity: number }[]): boolean {
    const cleanItems: { productId: ProductId; quantity: number }[] = [];
    let totalBoxes = 0;
    let totalCost = 0;

    for (const entry of items) {
      const qty = Math.max(0, Math.floor(entry.quantity));
      if (qty <= 0) continue;
      const pid = entry.productId;
      if (!(pid in PRODUCTS)) continue;
      if (!isProductUnlocked(pid, this.unlockedLicenses)) {
        const licId = PRODUCT_TO_LICENSE[pid];
        const licName = licId ? LICENSE_BY_ID[licId].name : 'Lisensi Produk';
        soundFX.playError();
        this.showToast(`Produk terkunci! Beli ${licName} di tab Lisensi.`);
        return false;
      }
      cleanItems.push({ productId: pid, quantity: qty });
      totalBoxes += qty;
      const unitBoxCost = this.wholesalePrices[pid] ?? PRODUCTS[pid].wholesaleBoxPrice;
      totalCost += unitBoxCost * qty;
    }

    if (totalBoxes === 0) return false;
    if (totalBoxes > 60) {
      soundFX.playError();
      this.showToast('Maksimal 60 kotak dalam sekali pengiriman!');
      return false;
    }

    if (cleanItems.length === 1 && cleanItems[0].quantity === 1) {
      return this.orderBox(cleanItems[0].productId);
    }

    if (this.balance < totalCost) {
      soundFX.playError();
      this.showToast('Saldo tidak cukup untuk memesan semua stok di keranjang!');
      return false;
    }

    if (this.coopClient.isActiveCoop()) {
      const reserved: { x: number; y: number; z: number }[] = [];
      const batchItems: {
        productId: ProductId;
        x: number;
        y: number;
        z: number;
        rotY: number;
      }[] = [];
      for (const entry of cleanItems) {
        for (let i = 0; i < entry.quantity; i++) {
          const pos = this.findNextWarehouseCratePos(reserved);
          reserved.push({ x: pos.x, y: pos.y, z: pos.z });
          batchItems.push({
            productId: entry.productId,
            x: pos.x,
            y: pos.y,
            z: pos.z,
            rotY: pos.rotY,
          });
        }
      }
      this.coopClient.sendAction({
        kind: 'order_boxes',
        items: batchItems,
      });
      return true;
    }

    this.balance -= totalCost;
    this.dayExpenses += totalCost;
    let missingShelfNote: string | null = null;
    for (const entry of cleanItems) {
      for (let i = 0; i < entry.quantity; i++) {
        this.spawnCrate(entry.productId);
      }
      if (!missingShelfNote) {
        const cat = PRODUCTS[entry.productId].category;
        const hasCatShelf = this.installedShelves.some((s) => s.category === cat);
        if (!hasCatShelf && cat === 'fridge') {
          missingShelfNote = ' Beli Kulkas di tab Rak & Letak untuk minuman dingin.';
        } else if (!hasCatShelf && cat === 'fruit') {
          missingShelfNote = ' Beli Rak Buah di tab Rak & Letak untuk buah segar.';
        }
      }
    }

    soundFX.playPop();
    this.saveProgress();
    const summaryLabel =
      cleanItems.length === 1
        ? `${totalBoxes} kotak ${PRODUCTS[cleanItems[0].productId].shortName} tiba di Area Gudang!`
        : `${totalBoxes} kotak (${cleanItems.length} produk) tiba di Area Gudang!`;
    this.showToast(missingShelfNote ? `${summaryLabel}${missingShelfNote}` : summaryLabel);
    this.hudDirty = true;
    this.emitHudState();
    return true;
  }

  public unlockLicense(licenseId: LicenseId): boolean {
    const def = LICENSE_BY_ID[licenseId];
    if (!def) return false;
    if (this.unlockedLicenses.includes(licenseId)) {
      soundFX.playError();
      this.showToast(`${def.name} sudah dibuka!`);
      return false;
    }
    const storeLevel = getStoreLevelProgress(this.storeXp).level;
    if (storeLevel < def.requiredLevel) {
      soundFX.playError();
      this.showToast(`Butuh Level Toko ${def.requiredLevel} untuk membuka ${def.name}!`);
      return false;
    }
    if (this.balance < def.price) {
      soundFX.playError();
      this.showToast(`Saldo tidak cukup! Butuh ${formatRupiah(def.price)}.`);
      return false;
    }

    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({ kind: 'unlock_license', licenseId });
      return true;
    }

    this.balance -= def.price;
    this.dayExpenses += def.price;
    this.unlockedLicenses = [...this.unlockedLicenses, licenseId];
    soundFX.playCashRegister();
    this.saveProgress();
    this.showToast(`${def.name} berhasil dibuka! Produk baru siap dipesan.`);
    this.hudDirty = true;
    this.emitHudState();
    return true;
  }

  public hireStaff(staffId: WarehouseStaffId): boolean {
    const def = WAREHOUSE_STAFF_BY_ID[staffId];
    if (!def) return false;
    if (this.hiredStaff.some((s) => s.id === staffId)) {
      soundFX.playError();
      this.showToast(`${def.shortName} sudah menjadi staf gudangmu!`);
      return false;
    }
    const storeLevel = getStoreLevelProgress(this.storeXp).level;
    if (storeLevel < def.requiredLevel) {
      soundFX.playError();
      this.showToast(`Butuh Level Toko ${def.requiredLevel} untuk merekrut ${def.shortName}!`);
      return false;
    }
    if (this.balance < def.hireCost) {
      soundFX.playError();
      this.showToast(`Saldo tidak cukup! Butuh ${formatRupiah(def.hireCost)} untuk rekrut ${def.shortName}.`);
      return false;
    }

    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({ kind: 'hire_staff', staffId });
      return true;
    }

    this.balance -= def.hireCost;
    this.dayExpenses += def.hireCost;
    this.hiredStaff = [...this.hiredStaff, { id: staffId, active: true }];
    this.syncWarehouseStaffEntities();
    soundFX.playCashRegister();
    this.saveProgress();
    this.showToast(`${def.name} mulai bekerja di gudang! Gaji ${formatRupiah(def.dailyWage)}/hari.`);
    this.hudDirty = true;
    this.emitHudState();
    return true;
  }

  public toggleStaffActive(staffId: WarehouseStaffId) {
    const entry = this.hiredStaff.find((s) => s.id === staffId);
    if (!entry) return;
    const def = WAREHOUSE_STAFF_BY_ID[staffId];

    if (this.coopClient.isActiveCoop()) {
      const entity = this.staffEntities.get(staffId);
      if (this.coopClient.getRole() === 'host' && entry.active && entity?.heldBox) {
        const dropPos = this.findNextWarehouseCratePos();
        this.coopClient.sendAction({
          kind: 'staff_drop_crate',
          staffId,
          x: dropPos.x,
          y: dropPos.y,
          z: dropPos.z,
          rotY: dropPos.rotY,
          productId: entity.heldBox.productId,
          count: entity.heldBox.count,
          maxCount: entity.heldBox.maxCount,
        });
        entity.heldBox = null;
        this.updateStaffHeldBoxVisual(entity, null);
      }
      this.coopClient.sendAction({ kind: 'toggle_staff', staffId });
      return;
    }

    if (entry.active) {
      const entity = this.staffEntities.get(staffId);
      if (entity?.heldBox && entity.heldBox.count > 0) {
        this.spawnCrate(entity.heldBox.productId, { count: entity.heldBox.count });
        entity.heldBox = null;
      }
    }
    entry.active = !entry.active;
    this.syncWarehouseStaffEntities();
    soundFX.playClick();
    this.saveProgress();
    this.showToast(
      entry.active
        ? `${def.shortName} kembali bertugas mengisi rak.`
        : `${def.shortName} diistirahatkan sementara (tidak digaji saat tutup buku).`
    );
    this.hudDirty = true;
    this.emitHudState();
  }

  public dismissStaff(staffId: WarehouseStaffId) {
    const idx = this.hiredStaff.findIndex((s) => s.id === staffId);
    if (idx === -1) return;
    const def = WAREHOUSE_STAFF_BY_ID[staffId];

    if (this.coopClient.isActiveCoop()) {
      const entity = this.staffEntities.get(staffId);
      if (this.coopClient.getRole() === 'host' && entity?.heldBox) {
        const dropPos = this.findNextWarehouseCratePos();
        this.coopClient.sendAction({
          kind: 'staff_drop_crate',
          staffId,
          x: dropPos.x,
          y: dropPos.y,
          z: dropPos.z,
          rotY: dropPos.rotY,
          productId: entity.heldBox.productId,
          count: entity.heldBox.count,
          maxCount: entity.heldBox.maxCount,
        });
        entity.heldBox = null;
      }
      this.coopClient.sendAction({ kind: 'dismiss_staff', staffId });
      return;
    }

    const entity = this.staffEntities.get(staffId);
    if (entity?.heldBox && entity.heldBox.count > 0) {
      this.spawnCrate(entity.heldBox.productId, { count: entity.heldBox.count });
    }
    this.hiredStaff.splice(idx, 1);
    this.syncWarehouseStaffEntities();
    soundFX.playClick();
    this.saveProgress();
    this.showToast(`${def.shortName} diberhentikan dari staf gudang.`);
    this.hudDirty = true;
    this.emitHudState();
  }

  public buyShelf(tier: ShelfTier, category: ShelfCategory = 'general'): boolean {
    const emptyBay = SHELF_BAYS.find(
      (cfg) =>
        cfg.category === category &&
        cfg.requiredExpansion <= this.expansionLevel &&
        !this.installedShelves.some((s) => s.bayIndex === cfg.index)
    );
    if (!emptyBay) {
      const hasLockedFutureBay = SHELF_BAYS.some(
        (cfg) => cfg.category === category && cfg.requiredExpansion > this.expansionLevel
      );
      soundFX.playError();
      this.showToast(
        hasLockedFutureBay
          ? 'Lokasi di area toko saat ini sudah penuh! Perluas toko di tab Ekspansi untuk buka lokasi baru.'
          : category === 'fruit'
            ? 'Semua lokasi rak buah di toko sudah terisi!'
            : category === 'fridge'
              ? 'Semua lokasi kulkas di toko sudah terisi!'
              : 'Semua lokasi rak umum di toko sudah terisi!'
      );
      return false;
    }

    const def = getShelfCatalog(category)[tier];
    if (this.balance < def.buyPrice) {
      soundFX.playError();
      this.showToast(`Saldo tidak cukup untuk membeli ${def.name}!`);
      return false;
    }

    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({ kind: 'buy_shelf', tier, category });
      return true;
    }

    this.balance -= def.buyPrice;
    this.dayExpenses += def.buyPrice;
    const installed = this.installShelfUnit(emptyBay.index, tier);

    // Relocate any floor crates that happen to sit where the new shelf spawns
    const cBox = installed.collider;
    this.crates.forEach((crate) => {
      const cx = crate.group.position.x;
      const cz = crate.group.position.z;
      if (
        cx + 0.36 > cBox.minX &&
        cx - 0.36 < cBox.maxX &&
        cz + 0.36 > cBox.minZ &&
        cz - 0.36 < cBox.maxZ
      ) {
        const safe = this.findSafeCrateDropPositionFor(cx, cz);
        crate.group.position.set(safe.x, 0, safe.z);
        crate.group.updateMatrix();
        crate.group.updateMatrixWorld(true);
        this.productInstancesDirty = true;
      }
    });

    soundFX.playCashRegister();
    this.saveProgress();
    this.showToast(`${def.name} (${def.badge}) dipasang di ${emptyBay.label}!`);
    this.hudDirty = true;
    this.emitHudState();
    return true;
  }

  public upgradeShelf(bayIndex: number, targetTier: ShelfTier): boolean {
    const existing = this.installedShelves.find((s) => s.bayIndex === bayIndex);
    const cfg = SHELF_BAYS[bayIndex];
    if (!existing || !cfg || targetTier <= existing.tier) return false;

    const cost = getShelfUpgradePrice(existing.tier, targetTier, cfg.category);
    if (this.balance < cost) {
      soundFX.playError();
      this.showToast('Saldo tidak cukup untuk upgrade rak ini!');
      return false;
    }

    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({ kind: 'upgrade_shelf', bayIndex, targetTier });
      return true;
    }

    const savedSlots = existing.slots.map((s) => ({
      slotIndex: s.slotIndex,
      productId: s.productId,
      count: s.count,
    }));

    const customerSlotSnapshot = this.customers.map((cust) => ({
      cust,
      targetIdx:
        cust.targetShelfSlot?.shelfIndex === bayIndex ? cust.targetShelfSlot.slotIndex : null,
      visitedIdxList: Array.from(cust.visitedSlots)
        .filter((s) => s.shelfIndex === bayIndex)
        .map((s) => s.slotIndex),
    }));

    this.balance -= cost;
    this.dayExpenses += cost;
    const upgraded = this.installShelfUnit(bayIndex, targetTier);

    savedSlots.forEach((saved) => {
      if (saved.productId && saved.count > 0) {
        const nextSlot = upgraded.slots.find((s) => s.slotIndex === saved.slotIndex);
        if (nextSlot) {
          this.placeItemOnSlot(nextSlot, saved.productId, saved.count);
        }
      }
    });

    customerSlotSnapshot.forEach(({ cust, targetIdx, visitedIdxList }) => {
      if (targetIdx !== null) {
        const mapped = upgraded.slots.find((s) => s.slotIndex === targetIdx);
        if (mapped) cust.targetShelfSlot = mapped;
      }
      visitedIdxList.forEach((vIdx) => {
        const mapped = upgraded.slots.find((s) => s.slotIndex === vIdx);
        if (mapped) cust.visitedSlots.add(mapped);
      });
    });

    const def = getShelfCatalog(cfg.category)[targetTier];
    soundFX.playCashRegister();
    this.saveProgress();
    this.showToast(`${cfg.label} di-upgrade ke ${def.name} (${def.badge})!`);
    this.hudDirty = true;
    this.emitHudState();
    return true;
  }

  public setProductPrice(productId: ProductId, newPrice: number) {
    const def = PRODUCTS[productId];
    const clamped = Math.max(def.minPrice, Math.min(def.maxPrice, Math.round(newPrice / 500) * 500));
    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({ kind: 'set_price', productId, newPrice: clamped });
      return;
    }
    this.prices[productId] = clamped;
    this.pricesHudDirty = true;
    this.shelfSlots.forEach((slot) => {
      if (slot.productId === productId) {
        this.refreshSlotPriceTag(slot);
      }
    });
    soundFX.playClick();
    this.saveProgress();
    this.showToast(`Harga ${def.shortName} diubah ke ${formatRupiah(clamped)}`);
    this.hudDirty = true;
    this.emitHudState();
  }

  public expandStore(): boolean {
    if (this.expansionLevel >= 3) {
      soundFX.playError();
      this.showToast('Toko sudah mencapai luas maksimal (3/3 ekspansi)!');
      return false;
    }
    const nextLevel = (this.expansionLevel + 1) as StoreExpansionLevel;
    const def = STORE_EXPANSIONS[nextLevel];
    if (this.balance < def.upgradePrice) {
      soundFX.playError();
      this.showToast(`Saldo kurang! Butuh ${formatRupiah(def.upgradePrice)} untuk ${def.name}.`);
      return false;
    }

    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({ kind: 'expand_store' });
      return true;
    }

    this.balance -= def.upgradePrice;
    this.dayExpenses += def.upgradePrice;
    this.expansionLevel = nextLevel;
    this.rebuildStoreStructure();
    this.inventoryHudDirty = true;
    soundFX.playCashRegister();
    this.saveProgress();
    this.showToast(`Toko diperluas ke ${def.name} (${def.areaSqm} m²)!`);
    this.hudDirty = true;
    this.emitHudState();
    return true;
  }

  private validateShelfPlacement(
    bayIndex: number,
    x: number,
    z: number,
    rotY: number,
    tier: ShelfTier,
    category: ShelfCategory
  ): { valid: boolean; reason: string | null } {
    const box = this.computeShelfCollider(x, z, rotY, category, tier);
    const zMin = this.getStoreZMin();

    if (box.minX < -7.32 || box.maxX > 7.32 || box.minZ < zMin + 0.16 || box.maxZ > 6.32) {
      return { valid: false, reason: 'Mentok dinding toko!' };
    }

    // Keep entrance door & welcome mat walkway clear
    if (box.minX < 1.55 && box.maxX > -1.55 && box.maxZ > 4.2 && box.minZ < 6.5) {
      return { valid: false, reason: 'Menghalangi pintu masuk!' };
    }

    // Keep warehouse drop & staff standby area clear
    if (box.minX < -3.65 && box.maxX > -6.85 && box.maxZ > 2.45 && box.minZ < 5.45) {
      return { valid: false, reason: 'Area gudang pengiriman!' };
    }

    // Keep checkout counter, queue line & cashier standing area clear
    if (box.minX < 5.75 && box.maxX > 1.7 && box.maxZ > 0.25 && box.minZ < 4.55) {
      return { valid: false, reason: 'Menghalangi area kasir & antrean!' };
    }

    const existing = this.installedShelves.find((s) => s.bayIndex === bayIndex);
    const pad = 0.04;
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      if (existing && c === existing.collider) continue;
      if (
        box.maxX + pad > c.minX &&
        box.minX - pad < c.maxX &&
        box.maxZ + pad > c.minZ &&
        box.minZ - pad < c.maxZ
      ) {
        return { valid: false, reason: 'Bertabrakan dengan rak/perabot lain!' };
      }
    }

    // Prevent placing directly on top of player
    if (
      this.playerPos.x + 0.34 > box.minX &&
      this.playerPos.x - 0.34 < box.maxX &&
      this.playerPos.z + 0.34 > box.minZ &&
      this.playerPos.z - 0.34 < box.maxZ
    ) {
      return { valid: false, reason: 'Mundur sedikit, posisimu di area rak!' };
    }

    return { valid: true, reason: null };
  }

  private createOrRebuildGhostMesh(category: ShelfCategory, tier: ShelfTier) {
    this.disposeGhostMesh();
    const { width, height, depth } = this.getShelfDimensions(category, tier);
    const group = new THREE.Group();

    const boxMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    const boxGeo = new THREE.BoxGeometry(width, height, depth);
    const boxMesh = new THREE.Mesh(boxGeo, boxMat);
    boxMesh.position.y = height / 2;
    group.add(boxMesh);

    const edgesGeo = new THREE.EdgesGeometry(boxGeo);
    const arrowMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const wire = new THREE.LineSegments(
      edgesGeo,
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 })
    );
    wire.position.y = height / 2;
    group.add(wire);

    // Front facing indicator arrow on floor (+Z in shelf local coords = customer front side)
    const arrowGeo = new THREE.ConeGeometry(0.22, 0.38, 3);
    arrowGeo.rotateX(Math.PI / 2);
    const arrow = new THREE.Mesh(arrowGeo, arrowMat);
    arrow.position.set(0, 0.04, depth / 2 + 0.34);
    group.add(arrow);

    this.ghostGroup = group;
    this.ghostBoxMat = boxMat;
    this.ghostArrowMat = arrowMat;
    this.scene.add(group);
  }

  private disposeGhostMesh() {
    if (!this.ghostGroup) return;
    this.scene.remove(this.ghostGroup);
    this.ghostGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
    this.ghostGroup = null;
    this.ghostBoxMat = null;
    this.ghostArrowMat = null;
  }

  public startMovingShelf(bayIndex: number) {
    const existing = this.installedShelves.find((s) => s.bayIndex === bayIndex);
    const cfg = SHELF_BAYS[bayIndex];
    if (!existing || !cfg) {
      soundFX.playError();
      this.showToast('Rak belum dipasang di slot ini.');
      return;
    }

    if (this.activeModal !== 'none') {
      this.closeModal(!this.isTouchMode);
    }

    const layout = this.getShelfLayout(bayIndex);
    this.createOrRebuildGhostMesh(cfg.category, existing.tier);
    const check = this.validateShelfPlacement(
      bayIndex,
      layout.x,
      layout.z,
      layout.rotY,
      existing.tier,
      cfg.category
    );
    this.movingShelf = {
      bayIndex,
      label: cfg.label,
      category: cfg.category,
      tier: existing.tier,
      x: layout.x,
      z: layout.z,
      rotY: layout.rotY,
      valid: check.valid,
      reason: check.reason,
    };
    this.updateMovingShelfPreview();
    soundFX.playClick();
    this.showToast(
      this.isTouchMode
        ? `Mode Pindah ${cfg.label} aktif! Arahkan layar & ketuk Pasang.`
        : `Mode Pindah ${cfg.label}: Arahkan kursor, [R] Putar 90°, Klik Kiri Pasang.`
    );
    this.hudDirty = true;
    this.emitHudState();
  }

  public rotateMovingShelf() {
    if (!this.movingShelf) return;
    const rawNext = this.movingShelf.rotY + Math.PI / 2;
    // Normalize to 4 crisp cardinal angles (0, PI/2, PI, -PI/2)
    const steps = Math.round(rawNext / (Math.PI / 2)) % 4;
    const normalized = steps === 3 ? -Math.PI / 2 : steps * (Math.PI / 2);
    this.movingShelf.rotY = normalized;
    this.updateMovingShelfPreview();
    soundFX.playClick();
    this.hudDirty = true;
    this.emitHudState();
  }

  public cancelMovingShelf(silent = false) {
    if (!this.movingShelf && !this.ghostGroup) return;
    this.movingShelf = null;
    this.disposeGhostMesh();
    if (!silent) {
      soundFX.playClick();
    }
    this.forceRenderFrames = Math.max(this.forceRenderFrames, 2);
    this.hudDirty = true;
    this.emitHudState();
  }

  public confirmMovingShelf(): boolean {
    if (!this.movingShelf) return false;
    const m = this.movingShelf;
    const check = this.validateShelfPlacement(
      m.bayIndex,
      m.x,
      m.z,
      m.rotY,
      m.tier,
      m.category
    );
    if (!check.valid) {
      soundFX.playError();
      this.showToast(check.reason || 'Posisi tidak valid!');
      return false;
    }

    const targetX = Number(m.x.toFixed(2));
    const targetZ = Number(m.z.toFixed(2));
    const targetRotY = Number(m.rotY.toFixed(4));
    const bayIndex = m.bayIndex;

    this.cancelMovingShelf(true);

    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({
        kind: 'move_shelf',
        bayIndex,
        x: targetX,
        z: targetZ,
        rotY: targetRotY,
      });
      return true;
    }

    this.applyMovedShelfTransform(bayIndex, targetX, targetZ, targetRotY);
    soundFX.playCashRegister();
    this.saveProgress();
    const cfg = SHELF_BAYS[bayIndex];
    this.showToast(`${cfg?.label ?? 'Rak'} dipindahkan ke posisi baru!`);
    this.hudDirty = true;
    this.emitHudState();
    return true;
  }

  private applyMovedShelfTransform(bayIndex: number, x: number, z: number, rotY: number) {
    const existing = this.installedShelves.find((s) => s.bayIndex === bayIndex);
    const cfg = SHELF_BAYS[bayIndex];
    if (!existing || !cfg) return;

    this.shelfLayouts[bayIndex] = { x, z, rotY };

    const savedSlots = existing.slots.map((s) => ({
      slotIndex: s.slotIndex,
      productId: s.productId,
      count: s.count,
    }));

    const customerSlotSnapshot = this.customers.map((cust) => ({
      cust,
      targetIdx:
        cust.targetShelfSlot?.shelfIndex === bayIndex ? cust.targetShelfSlot.slotIndex : null,
      visitedIdxList: Array.from(cust.visitedSlots)
        .filter((s) => s.shelfIndex === bayIndex)
        .map((s) => s.slotIndex),
    }));

    const staffSlotSnapshot: { staff: StaffEntity; targetIdx: number }[] = [];
    this.staffEntities.forEach((staff) => {
      if (staff.targetShelfSlot?.shelfIndex === bayIndex) {
        staffSlotSnapshot.push({ staff, targetIdx: staff.targetShelfSlot.slotIndex });
      }
    });

    const moved = this.installShelfUnit(bayIndex, existing.tier);

    savedSlots.forEach((saved) => {
      if (saved.productId && saved.count > 0) {
        const nextSlot = moved.slots.find((s) => s.slotIndex === saved.slotIndex);
        if (nextSlot) {
          this.placeItemOnSlot(nextSlot, saved.productId, saved.count);
        }
      }
    });

    customerSlotSnapshot.forEach(({ cust, targetIdx, visitedIdxList }) => {
      if (targetIdx !== null) {
        const mapped = moved.slots.find((s) => s.slotIndex === targetIdx);
        if (mapped) {
          cust.targetShelfSlot = mapped;
          if (cust.phase === 'browsing') {
            const stand = this.getSlotCustomerStandPos(mapped);
            cust.waypoints = this.buildAislePath(cust.parts.group.position, stand);
          }
        }
      }
      visitedIdxList.forEach((vIdx) => {
        const mapped = moved.slots.find((s) => s.slotIndex === vIdx);
        if (mapped) cust.visitedSlots.add(mapped);
      });
    });

    staffSlotSnapshot.forEach(({ staff, targetIdx }) => {
      const mapped = moved.slots.find((s) => s.slotIndex === targetIdx);
      if (mapped) {
        staff.targetShelfSlot = mapped;
        if (staff.phase === 'to_shelf') {
          const stand = this.getSlotCustomerStandPos(mapped);
          staff.waypoints = this.buildStaffFromWarehousePath(
            staff.parts.group.position,
            stand
          );
        }
      }
    });

    // Relocate any floor crates overlapping the moved shelf
    const cBox = moved.collider;
    this.crates.forEach((crate) => {
      const cx = crate.group.position.x;
      const cz = crate.group.position.z;
      if (
        cx + 0.36 > cBox.minX &&
        cx - 0.36 < cBox.maxX &&
        cz + 0.36 > cBox.minZ &&
        cz - 0.36 < cBox.maxZ
      ) {
        const safe = this.findSafeCrateDropPositionFor(cx, cz);
        crate.group.position.set(safe.x, 0, safe.z);
        crate.group.updateMatrix();
        crate.group.updateMatrixWorld(true);
        this.productInstancesDirty = true;
      }
    });

    this.inventoryHudDirty = true;
    this.forceRenderFrames = Math.max(this.forceRenderFrames, 2);
  }

  private updateMovingShelfPreview() {
    if (!this.movingShelf || !this.ghostGroup) return;
    this.raycaster.setFromCamera(_centerNDC, this.camera);
    const ray = this.raycaster.ray;
    let targetX = this.playerPos.x - Math.sin(this.yaw) * 3.0;
    let targetZ = this.playerPos.z - Math.cos(this.yaw) * 3.0;

    if (ray.intersectPlane(this.floorPlane, this._planeIntersect)) {
      const dx = this._planeIntersect.x - this.playerPos.x;
      const dz = this._planeIntersect.z - this.playerPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.01) {
        const clampedDist = THREE.MathUtils.clamp(dist, 1.65, 6.2);
        const scale = clampedDist / dist;
        targetX = this.playerPos.x + dx * scale;
        targetZ = this.playerPos.z + dz * scale;
      }
    }

    const snappedX = Math.round(targetX * 4) / 4;
    const snappedZ = Math.round(targetZ * 4) / 4;
    const clampedX = THREE.MathUtils.clamp(snappedX, -7.25, 7.25);
    const clampedZ = THREE.MathUtils.clamp(snappedZ, this.getStoreZMin() + 0.25, 6.25);

    const check = this.validateShelfPlacement(
      this.movingShelf.bayIndex,
      clampedX,
      clampedZ,
      this.movingShelf.rotY,
      this.movingShelf.tier,
      this.movingShelf.category
    );

    const changed =
      this.movingShelf.x !== clampedX ||
      this.movingShelf.z !== clampedZ ||
      this.movingShelf.valid !== check.valid ||
      this.movingShelf.reason !== check.reason;

    this.movingShelf.x = clampedX;
    this.movingShelf.z = clampedZ;
    this.movingShelf.valid = check.valid;
    this.movingShelf.reason = check.reason;

    this.ghostGroup.position.set(clampedX, 0, clampedZ);
    this.ghostGroup.rotation.y = this.movingShelf.rotY;
    if (this.ghostBoxMat) {
      this.ghostBoxMat.color.setHex(check.valid ? 0x22c55e : 0xef4444);
    }
    if (this.ghostArrowMat) {
      this.ghostArrowMat.color.setHex(check.valid ? 0x4ade80 : 0xfca5a5);
    }
    if (changed) {
      this.hudDirty = true;
    }
  }

  public resetShelfLayout() {
    this.cancelMovingShelf(true);
    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({ kind: 'reset_layout' });
      return;
    }
    this.applyResetShelfLayout();
    soundFX.playClick();
    this.saveProgress();
    this.showToast('Tata letak semua rak dikembalikan ke posisi awal.');
    this.hudDirty = true;
    this.emitHudState();
  }

  private applyResetShelfLayout() {
    const installedSnapshot = this.installedShelves.map((s) => ({
      bayIndex: s.bayIndex,
      tier: s.tier,
      slots: s.slots.map((slot) => ({
        slotIndex: slot.slotIndex,
        productId: slot.productId,
        count: slot.count,
      })),
    }));

    this.shelfLayouts = SHELF_BAYS.map((cfg) => ({
      x: cfg.x,
      z: cfg.z,
      rotY: cfg.rotY,
    }));

    installedSnapshot.forEach((snap) => {
      this.applyMovedShelfTransform(
        snap.bayIndex,
        SHELF_BAYS[snap.bayIndex].x,
        SHELF_BAYS[snap.bayIndex].z,
        SHELF_BAYS[snap.bayIndex].rotY
      );
    });
    this.inventoryHudDirty = true;
  }

  public renameStore(rawName: string) {
    const clean = sanitizeStoreName(rawName);
    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({ kind: 'rename_store', storeName: clean });
      return;
    }
    this.storeName = clean;
    this.applyStoreBrandingVisuals();
    soundFX.playClick();
    this.saveProgress();
    this.showToast(`Nama papan toko diubah menjadi "${clean}"!`);
    this.hudDirty = true;
    this.emitHudState();
  }

  public buyOrApplyFloorTheme(themeId: FloorThemeId): boolean {
    const def = FLOOR_THEME_BY_ID[themeId];
    if (!def) return false;
    const owned = this.unlockedFloorThemes.includes(themeId);
    if (!owned && this.balance < def.price) {
      soundFX.playError();
      this.showToast(`Saldo kurang! Butuh ${formatRupiah(def.price)} untuk ${def.name}.`);
      return false;
    }
    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction(
        owned ? { kind: 'apply_floor_theme', themeId } : { kind: 'buy_floor_theme', themeId }
      );
      return true;
    }
    if (!owned) {
      this.balance -= def.price;
      this.dayExpenses += def.price;
      this.unlockedFloorThemes = [...this.unlockedFloorThemes, themeId];
      soundFX.playCashRegister();
    } else {
      soundFX.playClick();
    }
    this.floorTheme = themeId;
    this.applyFloorThemeVisual();
    this.saveProgress();
    this.showToast(
      owned ? `Lantai diubah ke ${def.name}!` : `Lantai ${def.name} dibeli & dipasang!`
    );
    this.hudDirty = true;
    this.emitHudState();
    return true;
  }

  public buyOrApplyWallTheme(themeId: WallThemeId): boolean {
    const def = WALL_THEME_BY_ID[themeId];
    if (!def) return false;
    const owned = this.unlockedWallThemes.includes(themeId);
    if (!owned && this.balance < def.price) {
      soundFX.playError();
      this.showToast(`Saldo kurang! Butuh ${formatRupiah(def.price)} untuk ${def.name}.`);
      return false;
    }
    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction(
        owned ? { kind: 'apply_wall_theme', themeId } : { kind: 'buy_wall_theme', themeId }
      );
      return true;
    }
    if (!owned) {
      this.balance -= def.price;
      this.dayExpenses += def.price;
      this.unlockedWallThemes = [...this.unlockedWallThemes, themeId];
      soundFX.playCashRegister();
    } else {
      soundFX.playClick();
    }
    this.wallTheme = themeId;
    this.applyWallThemeVisual();
    this.saveProgress();
    this.showToast(
      owned ? `Cat dinding diubah ke ${def.name}!` : `Cat ${def.name} dibeli & diterapkan!`
    );
    this.hudDirty = true;
    this.emitHudState();
    return true;
  }

  public buyOrToggleDecoration(decorationId: DecorationId): boolean {
    const def = STORE_DECORATION_BY_ID[decorationId];
    if (!def) return false;
    const owned = this.ownedDecorations.includes(decorationId);
    if (!owned && this.balance < def.price) {
      soundFX.playError();
      this.showToast(`Saldo kurang! Butuh ${formatRupiah(def.price)} untuk ${def.name}.`);
      return false;
    }
    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction(
        owned
          ? { kind: 'toggle_decoration', decorationId }
          : { kind: 'buy_decoration', decorationId }
      );
      return true;
    }
    if (!owned) {
      this.balance -= def.price;
      this.dayExpenses += def.price;
      this.ownedDecorations = [...this.ownedDecorations, decorationId];
      this.activeDecorations = [...this.activeDecorations, decorationId];
      soundFX.playCashRegister();
      this.showToast(`${def.name} dibeli & dipasang! (+${def.ratingBonus.toFixed(2)}★)`);
    } else {
      const isCurrentlyActive = this.activeDecorations.includes(decorationId);
      this.activeDecorations = isCurrentlyActive
        ? this.activeDecorations.filter((id) => id !== decorationId)
        : [...this.activeDecorations, decorationId];
      soundFX.playClick();
      this.showToast(
        isCurrentlyActive ? `${def.name} disimpan.` : `${def.name} dipasang kembali!`
      );
    }
    this.syncDecorationsVisuals();
    this.saveProgress();
    this.hudDirty = true;
    this.emitHudState();
    return true;
  }

  private computeNextDayPriceRoll(targetEvent: DailyEventId = this.dailyEvent) {
    const wholesalePool =
      targetEvent === 'wholesale_promo'
        ? [-0.14, -0.12, -0.10, -0.08, -0.08, -0.05, 0, 0, 0.03]
        : [-0.08, -0.05, -0.03, 0, 0, 0, 0.04, 0.07, 0.10];
    for (let i = wholesalePool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [wholesalePool[i], wholesalePool[j]] = [wholesalePool[j], wholesalePool[i]];
    }

    const retailPool =
      targetEvent === 'payday_boom'
        ? [-0.03, 0, 0.03, 0.05, 0.07, 0.08, 0.10, 0.10]
        : [-0.06, -0.03, 0, 0, 0, 0.04, 0.07, 0.10];
    for (let i = retailPool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [retailPool[i], retailPool[j]] = [retailPool[j], retailPool[i]];
    }

    let wholesaleDiscountCount = 0;
    let wholesaleHikeCount = 0;
    let retailHikeCount = 0;
    let retailDropCount = 0;

    const nextWholesalePrices = { ...this.wholesalePrices };
    const nextMarketPrices = { ...this.marketPrices };
    const nextPrices = { ...this.prices };

    PRODUCT_LIST.forEach((def, idx) => {
      let wMod = wholesalePool[idx % wholesalePool.length] ?? 0;
      if (targetEvent === 'fruit_festival' && def.category === 'fruit') {
        wMod = idx % 2 === 0 ? -0.14 : -0.10;
      }
      if (wMod < 0) wholesaleDiscountCount += 1;
      if (wMod > 0) wholesaleHikeCount += 1;
      const wRaw = def.wholesaleBoxPrice * (1 + wMod);
      nextWholesalePrices[def.id] = Math.max(12000, Math.round(wRaw / 1000) * 1000);

      let rMod = retailPool[idx % retailPool.length] ?? 0;
      if (targetEvent === 'hot_weather' && def.category === 'fridge') {
        rMod = Math.max(rMod, idx % 3 === 0 ? 0.10 : 0.06);
      } else if (targetEvent === 'hot_weather' && def.category === 'fruit') {
        rMod = Math.max(rMod, 0.04);
      } else if (targetEvent === 'rainy_day' && def.category === 'general') {
        rMod = Math.max(rMod, idx % 2 === 0 ? 0.07 : 0.04);
      } else if (targetEvent === 'rainy_day' && def.category === 'fridge') {
        rMod = Math.min(rMod, 0);
      }
      if (rMod > 0) retailHikeCount += 1;
      if (rMod < 0) retailDropCount += 1;
      const prevMarket = this.marketPrices[def.id] || def.basePrice;
      const playerDelta = this.prices[def.id] - prevMarket;
      const nextMarket = Math.max(
        def.minPrice,
        Math.min(def.maxPrice, Math.round((def.basePrice * (1 + rMod)) / 500) * 500)
      );
      nextMarketPrices[def.id] = nextMarket;
      if (rMod > 0 && playerDelta === 0) {
        nextPrices[def.id] = nextMarket;
      } else {
        nextPrices[def.id] = Math.max(def.minPrice, Math.min(def.maxPrice, this.prices[def.id]));
      }
    });

    return {
      nextWholesalePrices,
      nextMarketPrices,
      nextPrices,
      wholesaleDiscountCount,
      wholesaleHikeCount,
      retailHikeCount,
      retailDropCount,
    };
  }

  private rollDailyMarketAndWholesalePrices(announceToast = false) {
    const rolled = this.computeNextDayPriceRoll(this.dailyEvent);
    this.wholesalePrices = rolled.nextWholesalePrices;
    this.marketPrices = rolled.nextMarketPrices;
    this.prices = rolled.nextPrices;
    this.pricesHudDirty = true;

    this.shelfSlots.forEach((slot) => {
      if (slot.productId) {
        this.refreshSlotPriceTag(slot);
      }
    });

    if (announceToast) {
      const eventName = DAILY_EVENT_BY_ID[this.dailyEvent]?.name ?? 'Hari Cerah Normal';
      this.showToast(
        `Hari ke-${this.day} · ${eventName}! Jual: ${rolled.retailHikeCount} naik, ${rolled.retailDropCount} turun · Grosir: ${rolled.wholesaleDiscountCount} diskon.`
      );
    }
  }

  public nextDay() {
    const nextDailyEvent = pickNextDailyEvent(this.dailyEvent, this.day + 1);
    if (this.coopClient.isActiveCoop()) {
      const rolled = this.computeNextDayPriceRoll(nextDailyEvent);
      this.coopClient.sendAction({
        kind: 'next_day',
        nextDailyEvent,
        nextMarketPrices: rolled.nextMarketPrices,
        nextWholesalePrices: rolled.nextWholesalePrices,
        nextPrices: rolled.nextPrices,
      });
      return;
    }
    this.day += 1;
    this.dailyEvent = nextDailyEvent;
    this.minuteOfDay = 480; // 08:00
    this.isStoreClosing = false;
    this.timeScale = 1;
    this.dayRevenue = 0;
    this.dayExpenses = 0;
    this.dayOperatingCost = 0;
    this.dayOperatingCostCharged = false;
    this.dayStaffWages = 0;
    this.dayCustomersServed = 0;
    this.dayItemsSold = 0;
    this.dayProductSales = createEmptyProductCounts();
    this.productSalesHudDirty = true;
    this.daySummary = null;
    this.customerSpawnTimer = 3;
    this.activeModal = 'none';
    this.rollDailyMarketAndWholesalePrices(true);
    this.updateDayLighting();
    this.refreshDoorSign();
    this.saveProgress();
    this.requestLock();
    soundFX.playDoorChime();
    this.hudDirty = true;
    this.emitHudState();
  }

  private refreshDoorSign() {
    if (!this.doorSignCanvas || !this.doorSignTexture) return;
    drawOpenClosedSignCanvas(this.doorSignCanvas, !this.isStoreClosing);
    this.doorSignTexture.needsUpdate = true;
  }

  public toggleDoorSign() {
    if (this.minuteOfDay >= this.closeMinute) {
      soundFX.playError();
      this.showToast('Sudah lewat jam tutup (20:00). Layani pelanggan tersisa untuk tutup buku.');
      return;
    }

    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({ kind: 'toggle_door' });
      return;
    }

    this.isStoreClosing = !this.isStoreClosing;
    this.refreshDoorSign();
    soundFX.playDoorChime();
    this.saveProgress();

    if (this.isStoreClosing) {
      if (this.customers.length === 0 && !this.activeCustomer) {
        this.showToast('Papan diubah ke TUTUP — tekan [T] atau klik Tutup Buku untuk akhiri hari.');
      } else {
        this.showToast('Papan diubah ke TUTUP — tidak ada pelanggan baru yang masuk.');
      }
    } else {
      this.showToast('Papan diubah ke BUKA — toko kembali menerima pelanggan!');
    }

    this.hudDirty = true;
    this.emitHudState();
  }

  public toggleTimeScale() {
    if (!this.hasStarted || this.activeModal === 'summary') return;
    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({ kind: 'toggle_timescale' });
      return;
    }
    this.timeScale = this.timeScale === 1 ? 3 : 1;
    soundFX.playClick();
    this.showToast(
      this.timeScale === 3
        ? 'Kecepatan waktu 3x aktif — hari berjalan lebih cepat!'
        : 'Kecepatan waktu kembali normal (1x).'
    );
    this.hudDirty = true;
    this.emitHudState();
  }

  public closeDayEarly() {
    if (!this.hasStarted || this.activeModal === 'summary') return;
    if (this.customers.length > 0 || this.activeCustomer) {
      soundFX.playError();
      this.showToast('Layani atau tunggu pelanggan yang masih di toko keluar dahulu!');
      return;
    }
    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({ kind: 'close_day' });
      return;
    }
    this.isStoreClosing = true;
    this.refreshDoorSign();
    soundFX.playClick();
    this.triggerEndOfDaySummary();
  }

  public completeCheckoutPayment(method: PaymentMethod) {
    if (!this.activeCustomer || this.activeCustomer.phase !== 'paying') return;
    if (!this.beltItems.every((i) => i.scanned)) {
      soundFX.playError();
      this.showToast('Pindai semua barang terlebih dahulu!');
      return;
    }
    if (method !== this.activeCustomer.paymentMethod) {
      soundFX.playError();
      const payLabel =
        this.activeCustomer.paymentMethod === 'cash'
          ? 'Tunai'
          : this.activeCustomer.paymentMethod === 'qris'
            ? 'QRIS'
            : 'Kartu';
      const expected =
        this.activeCustomer.paymentMethod === 'cash'
          ? 'Laci Tunai'
          : this.activeCustomer.paymentMethod === 'qris'
            ? 'Stand QRIS'
            : 'Mesin EDC Kartu';
      this.showToast(`Pelanggan membayar pakai ${payLabel} — klik ${expected}!`);
      return;
    }

    if (method === 'qris') {
      // Direct counter QRIS scan — instant confirmation without extra modal overhead
      if (this.coopClient.isActiveCoop()) {
        this.coopClient.sendAction({ kind: 'complete_checkout', method: 'qris' });
        return;
      }
      this.finalizeActiveCheckout('qris');
      return;
    }

    if (method === 'cash') {
      // Open Cash Register Drawer UI for interactive change counting
      soundFX.playDrawerOpen();
      this.clearInputs();
      this.activeModal = 'cash_register';
      if (document.pointerLockElement) {
        document.exitPointerLock();
      }
      this.hudDirty = true;
      this.emitHudState();
      return;
    }

    // Open interactive EDC / ATM terminal UI so the player enters the total price manually
    soundFX.playClick();
    this.clearInputs();
    this.activeModal = 'card_terminal';
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.hudDirty = true;
    this.emitHudState();
  }

  public confirmCashRegisterCheckout() {
    if (!this.activeCustomer || this.activeCustomer.phase !== 'paying') return;
    this.activeModal = 'none';
    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({ kind: 'complete_checkout', method: 'cash' });
      if (this.hasStarted) this.requestLock();
      this.hudDirty = true;
      this.emitHudState();
      return;
    }
    this.finalizeActiveCheckout('cash');
    if (this.hasStarted) {
      this.requestLock();
    }
  }

  public confirmCardTerminalCheckout() {
    if (!this.activeCustomer || this.activeCustomer.phase !== 'paying') return;
    this.activeModal = 'none';
    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({ kind: 'complete_checkout', method: 'card' });
      if (this.hasStarted) this.requestLock();
      this.hudDirty = true;
      this.emitHudState();
      return;
    }
    this.finalizeActiveCheckout('card');
    if (this.hasStarted) {
      this.requestLock();
    }
  }

  private finalizeActiveCheckout(method: PaymentMethod) {
    if (!this.activeCustomer) return;

    const itemCount = this.beltItems.length;
    const total = this.beltItems.reduce((acc, item) => acc + item.price, 0);
    this.balance += total;
    this.dayRevenue += total;
    this.dayCustomersServed += 1;
    this.dayItemsSold += itemCount;
    this.beltItems.forEach((item) => {
      this.dayProductSales[item.productId] = (this.dayProductSales[item.productId] ?? 0) + 1;
    });
    this.productSalesHudDirty = true;

    const prevLevel = getStoreLevelProgress(this.storeXp).level;
    this.storeXp += 15 + itemCount * 10;
    const nextLevel = getStoreLevelProgress(this.storeXp).level;

    if (method === 'qris') {
      soundFX.playQrisSuccess();
    } else if (method === 'card') {
      soundFX.playCardApproved();
    } else {
      soundFX.playCashRegister();
    }
    if (method === 'cash') {
      this.cashDrawerBounce = 1;
    }
    this.showToast(
      nextLevel > prevLevel
        ? `Transaksi +${formatRupiah(total)} · Toko naik ke Level ${nextLevel}!`
        : method === 'qris'
          ? `Scan QRIS berhasil! +${formatRupiah(total)}`
          : `Transaksi selesai! +${formatRupiah(total)}`
    );

    // Clear belt items
    this.beltItems.forEach((item) => {
      this.checkoutRig.group.remove(item.mesh);
      this.disposeEphemeralObject(item.mesh);
      const idx = this.interactables.indexOf(item.hitMesh);
      if (idx !== -1) this.interactables.splice(idx, 1);
    });
    this.beltItems = [];

    // Release customer to leave with happy reaction
    const leavingCust = this.activeCustomer;
    this.showCustomerReaction(leavingCust, 'Terima kasih!', 'good', 0.04);
    leavingCust.phase = 'leaving';
    leavingCust.parts.statusMesh.visible = false;
    leavingCust.parts.patienceGroup.visible = false;
    leavingCust.waypoints = [
      new THREE.Vector3(1.8, 0, 2.2),
      this.doorInsidePos.clone(),
      this.doorOutsidePos.clone(),
    ];
    this.activeCustomer = null;

    // Advance queue
    this.advanceCustomerQueue();
    this.refreshPosScreen();
    this.saveProgress();
    this.hudDirty = true;
    this.emitHudState();
  }

  // ==================== CO-OP MULTIPLAYER SYNC ====================

  private buildCoopStoreSnapshot(): CoopStoreSnapshot {
    return {
      balance: this.balance,
      day: this.day,
      dailyEvent: this.dailyEvent,
      minuteOfDay: this.minuteOfDay,
      isStoreClosing: this.isStoreClosing,
      storeRating: this.storeRating,
      storeXp: this.storeXp,
      unlockedLicenses: [...this.unlockedLicenses],
      hiredStaff: this.hiredStaff.map((s) => ({ ...s })),
      timeScale: this.timeScale,
      dayRevenue: this.dayRevenue,
      dayExpenses: this.dayExpenses,
      dayOperatingCost: this.dayOperatingCost,
      dayOperatingCostCharged: this.dayOperatingCostCharged,
      dayStaffWages: this.dayStaffWages,
      dayCustomersServed: this.dayCustomersServed,
      dayItemsSold: this.dayItemsSold,
      dayProductSales: { ...this.dayProductSales },
      salesHistory: this.salesHistory.map((r) => ({ ...r, productSales: { ...r.productSales } })),
      prices: { ...this.prices },
      marketPrices: { ...this.marketPrices },
      wholesalePrices: { ...this.wholesalePrices },
      shelfTiers: SHELF_BAYS.map(
        (b) => this.installedShelves.find((s) => s.bayIndex === b.index)?.tier ?? null
      ),
      shelfLayouts: this.shelfLayouts.map((l) => ({ x: l.x, z: l.z, rotY: l.rotY })),
      shelfSlots: this.shelfSlots.map((s) => ({
        shelfIndex: s.shelfIndex,
        slotIndex: s.slotIndex,
        productId: s.productId,
        count: s.count,
      })),
      crates: this.crates.map((c) => ({
        id: c.id,
        productId: c.productId,
        count: c.count,
        maxCount: c.maxCount,
        x: c.group.position.x,
        y: c.group.position.y,
        z: c.group.position.z,
        rotY: c.group.rotation.y,
      })),
      expansionLevel: this.expansionLevel,
      storeName: this.storeName,
      floorTheme: this.floorTheme,
      wallTheme: this.wallTheme,
      unlockedFloorThemes: [...this.unlockedFloorThemes],
      unlockedWallThemes: [...this.unlockedWallThemes],
      ownedDecorations: [...this.ownedDecorations],
      activeDecorations: [...this.activeDecorations],
    };
  }

  private applyFullCoopStoreState(store: CoopStoreSnapshot, sim: CoopSimSnapshot) {
    const nextExp =
      store.expansionLevel === 1 || store.expansionLevel === 2 || store.expansionLevel === 3
        ? store.expansionLevel
        : 0;
    this.expansionLevel = nextExp;
    this.rebuildStoreStructure();
    this.playerPos.z = Math.max(this.getStoreZMin() + 0.48, this.playerPos.z);

    this.storeName = sanitizeStoreName(store.storeName || DEFAULT_STORE_NAME);
    const floorSet = new Set<FloorThemeId>(['terrazzo_klasik']);
    if (Array.isArray(store.unlockedFloorThemes)) {
      store.unlockedFloorThemes.forEach((id) => {
        if (id in FLOOR_THEME_BY_ID) floorSet.add(id);
      });
    }
    this.unlockedFloorThemes = Array.from(floorSet);
    this.floorTheme =
      store.floorTheme && this.unlockedFloorThemes.includes(store.floorTheme)
        ? store.floorTheme
        : 'terrazzo_klasik';

    const wallSet = new Set<WallThemeId>(['sage_klasik']);
    if (Array.isArray(store.unlockedWallThemes)) {
      store.unlockedWallThemes.forEach((id) => {
        if (id in WALL_THEME_BY_ID) wallSet.add(id);
      });
    }
    this.unlockedWallThemes = Array.from(wallSet);
    this.wallTheme =
      store.wallTheme && this.unlockedWallThemes.includes(store.wallTheme)
        ? store.wallTheme
        : 'sage_klasik';

    const ownedDecoSet = new Set<DecorationId>();
    if (Array.isArray(store.ownedDecorations)) {
      store.ownedDecorations.forEach((id) => {
        if (id in STORE_DECORATION_BY_ID) ownedDecoSet.add(id);
      });
    }
    this.ownedDecorations = Array.from(ownedDecoSet);
    this.activeDecorations = Array.isArray(store.activeDecorations)
      ? store.activeDecorations.filter((id) => ownedDecoSet.has(id))
      : [];

    this.shelfLayouts = SHELF_BAYS.map((cfg, idx) => {
      const saved = store.shelfLayouts?.[idx];
      if (
        saved &&
        typeof saved.x === 'number' &&
        Number.isFinite(saved.x) &&
        typeof saved.z === 'number' &&
        Number.isFinite(saved.z) &&
        typeof saved.rotY === 'number' &&
        Number.isFinite(saved.rotY)
      ) {
        return { x: saved.x, z: saved.z, rotY: saved.rotY };
      }
      return { x: cfg.x, z: cfg.z, rotY: cfg.rotY };
    });

    this.applyFloorThemeVisual();
    this.applyWallThemeVisual();
    this.applyStoreBrandingVisuals();
    this.syncDecorationsVisuals();

    this.balance = store.balance;
    this.day = store.day;
    this.dailyEvent = isValidDailyEventId(store.dailyEvent) ? store.dailyEvent : 'normal';
    this.minuteOfDay = store.minuteOfDay;
    this.isStoreClosing = store.isStoreClosing;
    this.storeRating = store.storeRating;
    this.storeXp = Math.max(0, Math.floor(store.storeXp ?? 0));
    const licSet = new Set<LicenseId>(['starter']);
    if (Array.isArray(store.unlockedLicenses)) {
      store.unlockedLicenses.forEach((id) => {
        if (id in LICENSE_BY_ID) licSet.add(id);
      });
    }
    this.unlockedLicenses = Array.from(licSet);
    this.hiredStaff = Array.isArray(store.hiredStaff)
      ? store.hiredStaff
          .filter((s) => s && s.id in WAREHOUSE_STAFF_BY_ID)
          .map((s) => ({ id: s.id, active: Boolean(s.active) }))
      : [];
    this.syncWarehouseStaffEntities();

    this.timeScale = store.timeScale === 3 ? 3 : 1;
    this.dayRevenue = store.dayRevenue;
    this.dayExpenses = store.dayExpenses;
    this.dayOperatingCost = store.dayOperatingCost;
    this.dayOperatingCostCharged = store.dayOperatingCostCharged;
    this.dayStaffWages = store.dayStaffWages ?? 0;
    this.dayCustomersServed = store.dayCustomersServed;
    this.dayItemsSold = store.dayItemsSold;
    this.dayProductSales = { ...store.dayProductSales };
    this.salesHistory = store.salesHistory.map((r) => ({
      ...r,
      productSales: { ...r.productSales },
    }));
    this.prices = { ...store.prices };
    this.marketPrices = { ...store.marketPrices };
    this.wholesalePrices = { ...store.wholesalePrices };
    this.pricesHudDirty = true;
    this.productSalesHudDirty = true;
    this.daySummary = sim.daySummary ?? null;

    // Clear existing customers & belt items before applying room sim snapshot
    this.beltItems.forEach((item) => {
      this.checkoutRig.group.remove(item.mesh);
      this.disposeEphemeralObject(item.mesh);
      const idx = this.interactables.indexOf(item.hitMesh);
      if (idx !== -1) this.interactables.splice(idx, 1);
    });
    this.beltItems = [];
    this.activeCustomer = null;

    this.customers.forEach((cust) => {
      this.releaseCustomerParts(cust.parts);
    });
    this.customers = [];

    // Rebuild shelves cleanly from server tiers & slots
    SHELF_BAYS.forEach((cfg) => {
      const tier = store.shelfTiers[cfg.index];
      if (tier === 1 || tier === 2 || tier === 3) {
        this.installShelfUnit(cfg.index, tier);
      } else {
        this.removeShelfUnit(cfg.index);
      }
    });

    store.shelfSlots.forEach((savedSlot) => {
      const slot = this.findSlot(savedSlot.shelfIndex, savedSlot.slotIndex);
      if (slot && savedSlot.productId && savedSlot.count > 0) {
        this.placeItemOnSlot(slot, savedSlot.productId, savedSlot.count);
      }
    });

    // Rebuild crates using authoritative server IDs
    this.crates.forEach((crate) => {
      this.scene.remove(crate.group);
      this.disposeEphemeralObject(crate.group);
      const idx = this.interactables.indexOf(crate.hitMesh);
      if (idx !== -1) this.interactables.splice(idx, 1);
    });
    this.crates = [];
    this.productInstancesDirty = true;
    this.inventoryHudDirty = true;

    store.crates.forEach((c) => {
      if (c.productId in PRODUCTS && c.count > 0) {
        this.spawnCrate(c.productId, {
          id: c.id,
          count: c.count,
          x: c.x,
          y: c.y,
          z: c.z,
          rotY: c.rotY,
        });
      }
    });

    this.heldBox = null;
    this.updateHeldBoxVisual();
    this.updateDayLighting();
    this.refreshDoorSign();
    this.applyCoopSimSnapshot(sim);
    this.refreshPosScreen();
    this.forceRenderFrames = Math.max(this.forceRenderFrames, 2);
    this.hudDirty = true;
    this.emitHudState();
  }

  private handleCoopJoined(payload: RoomJoinedPayload) {
    this.coopConnected = true;
    this.coopPlayersList = payload.players;
    this.applyFullCoopStoreState(payload.store, payload.sim);
    this.syncRemotePlayersList(payload.players);
    this.showToast(
      payload.isHost
        ? `Room Co-op ${payload.roomCode} dibuat! Bagikan kode ke temanmu.`
        : `Bergabung ke Room Co-op ${payload.roomCode}!`
    );
    this.pendingCoopCallbacks?.onJoined?.();
    this.hudDirty = true;
    this.emitHudState();
  }

  private handleCoopRoomError(message: string) {
    soundFX.playError();
    if (this.pendingCoopCallbacks?.onError) {
      this.pendingCoopCallbacks.onError(message);
    } else {
      this.showToast(message);
    }
  }

  private handleCoopPlayerJoined(player: CoopPlayerInfo, players: CoopPlayerInfo[]) {
    this.coopPlayersList = players;
    this.syncRemotePlayersList(players);
    soundFX.playDoorChime();
    this.showToast(`${player.name} bergabung ke toko!`);
    this.hudDirty = true;
    this.emitHudState();
  }

  private handleCoopPlayerLeft(payload: {
    playerId: string;
    playerName: string;
    hostId: string;
    promotedHostId: string | null;
    players: CoopPlayerInfo[];
  }) {
    this.coopPlayersList = payload.players;
    this.syncRemotePlayersList(payload.players);
    if (payload.promotedHostId === this.coopClient.getPlayerId()) {
      this.showToast(`${payload.playerName} keluar. Kamu sekarang menjadi Host toko!`);
    } else {
      this.showToast(`${payload.playerName} keluar dari room.`);
    }
    this.hudDirty = true;
    this.emitHudState();
  }

  private handleCoopPlayerMoved(payload: {
    playerId: string;
    x: number;
    y: number;
    z: number;
    yaw: number;
    heldBox: HeldBoxState | null;
  }) {
    const remote = this.remotePlayers.get(payload.playerId);
    if (!remote) return;
    remote.targetPos.set(payload.x, 0, payload.z);
    remote.targetYaw = payload.yaw + Math.PI;
    this.updateRemotePlayerHeldBoxVisual(remote, payload.heldBox);
  }

  private syncRemotePlayersList(players: CoopPlayerInfo[]) {
    const myId = this.coopClient.getPlayerId();
    const activeIds = new Set<string>();

    players.forEach((p) => {
      if (p.id === myId) return;
      activeIds.add(p.id);
      let existing = this.remotePlayers.get(p.id);
      if (!existing) {
        const parts = this.modelFactory.createRemotePlayerModel(p.name, p.color);
        parts.group.position.set(p.x, 0, p.z);
        parts.group.rotation.y = p.yaw + Math.PI;
        this.scene.add(parts.group);
        existing = {
          id: p.id,
          name: p.name,
          color: p.color,
          isHost: p.isHost,
          parts,
          targetPos: new THREE.Vector3(p.x, 0, p.z),
          targetYaw: p.yaw + Math.PI,
          walkCycle: 0,
          heldBox: null,
        };
        this.remotePlayers.set(p.id, existing);
      } else {
        existing.isHost = p.isHost;
      }
      this.updateRemotePlayerHeldBoxVisual(existing, p.heldBox);
    });

    Array.from(this.remotePlayers.keys()).forEach((id) => {
      if (!activeIds.has(id)) {
        const rem = this.remotePlayers.get(id)!;
        this.scene.remove(rem.parts.group);
        rem.parts.nametagTexture.dispose();
        this.disposeEphemeralObject(rem.parts.group);
        this.remotePlayers.delete(id);
      }
    });
  }

  private clearRemotePlayers() {
    this.remotePlayers.forEach((rem) => {
      this.scene.remove(rem.parts.group);
      rem.parts.nametagTexture.dispose();
      this.disposeEphemeralObject(rem.parts.group);
    });
    this.remotePlayers.clear();
  }

  private updateRemotePlayerHeldBoxVisual(
    remote: RemotePlayerEntity,
    heldBox: HeldBoxState | null
  ) {
    const prevKey = remote.heldBox ? `${remote.heldBox.productId}:${remote.heldBox.count}` : 'none';
    const nextKey = heldBox ? `${heldBox.productId}:${heldBox.count}` : 'none';
    if (prevKey === nextKey) return;

    remote.heldBox = heldBox ? { ...heldBox } : null;
    if (!heldBox) {
      while (remote.parts.heldBoxGroup.children.length > 0) {
        const child = remote.parts.heldBoxGroup.children[0];
        remote.parts.heldBoxGroup.remove(child);
        this.disposeEphemeralObject(child);
      }
      remote.heldBoxVisualProductId = null;
      remote.parts.leftArm.rotation.x = 0;
      remote.parts.rightArm.rotation.x = 0;
      return;
    }

    const visibleCount = Math.min(heldBox.count, 6);
    const existingBox = remote.parts.heldBoxGroup.children[0];
    if (existingBox && remote.heldBoxVisualProductId === heldBox.productId) {
      const itemsGroup = existingBox.getObjectByName('crateItems');
      if (itemsGroup) {
        for (let i = 0; i < itemsGroup.children.length; i++) {
          itemsGroup.children[i].visible = i < visibleCount;
        }
      }
      remote.parts.leftArm.rotation.x = -0.7;
      remote.parts.rightArm.rotation.x = -0.7;
      return;
    }

    while (remote.parts.heldBoxGroup.children.length > 0) {
      const child = remote.parts.heldBoxGroup.children[0];
      remote.parts.heldBoxGroup.remove(child);
      this.disposeEphemeralObject(child);
    }

    const boxMesh = this.modelFactory.createCrateMesh(heldBox.productId, 6, false);
    boxMesh.scale.setScalar(0.62);
    boxMesh.children.forEach((c) => {
      if (c instanceof THREE.Mesh && c.material instanceof THREE.MeshBasicMaterial && c.material.transparent) {
        c.visible = false;
      }
    });
    const itemsGroup = boxMesh.getObjectByName('crateItems');
    if (itemsGroup) {
      for (let i = 0; i < itemsGroup.children.length; i++) {
        itemsGroup.children[i].visible = i < visibleCount;
      }
    }
    remote.parts.heldBoxGroup.add(boxMesh);
    remote.heldBoxVisualProductId = heldBox.productId;
    remote.parts.leftArm.rotation.x = -0.7;
    remote.parts.rightArm.rotation.x = -0.7;
  }

  private updateRemotePlayers(delta: number) {
    this.remotePlayers.forEach((rem) => {
      const pos = rem.parts.group.position;
      const dx = rem.targetPos.x - pos.x;
      const dz = rem.targetPos.z - pos.z;
      const dist = Math.hypot(dx, dz);

      pos.x = THREE.MathUtils.damp(pos.x, rem.targetPos.x, 12, delta);
      pos.z = THREE.MathUtils.damp(pos.z, rem.targetPos.z, 12, delta);

      // Shortest-angle yaw damping
      let yawDiff = ((rem.targetYaw - rem.parts.group.rotation.y + Math.PI) % (Math.PI * 2)) - Math.PI;
      if (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      rem.parts.group.rotation.y += yawDiff * Math.min(1, delta * 14);

      if (dist > 0.03) {
        rem.walkCycle += delta * 9;
        const swing = Math.sin(rem.walkCycle) * 0.52;
        rem.parts.leftLeg.rotation.x = swing;
        rem.parts.rightLeg.rotation.x = -swing;
        if (!rem.heldBox) {
          rem.parts.leftArm.rotation.x = -swing * 0.45;
          rem.parts.rightArm.rotation.x = swing * 0.45;
        }
      } else {
        rem.parts.leftLeg.rotation.x = THREE.MathUtils.damp(rem.parts.leftLeg.rotation.x, 0, 10, delta);
        rem.parts.rightLeg.rotation.x = THREE.MathUtils.damp(rem.parts.rightLeg.rotation.x, 0, 10, delta);
        if (!rem.heldBox) {
          rem.parts.leftArm.rotation.x = THREE.MathUtils.damp(rem.parts.leftArm.rotation.x, 0, 10, delta);
          rem.parts.rightArm.rotation.x = THREE.MathUtils.damp(rem.parts.rightArm.rotation.x, 0, 10, delta);
        }
      }
    });
  }

  private handleCoopStoreEvent(payload: StoreEventPayload) {
    const myId = this.coopClient.getPlayerId();
    const isSelf = payload.actorId === myId;
    const action = payload.action;

    this.balance = payload.balance;
    this.dayExpenses = payload.dayExpenses;
    this.dayRevenue = payload.dayRevenue;
    this.dayCustomersServed = payload.dayCustomersServed;
    this.dayItemsSold = payload.dayItemsSold;
    this.dayProductSales = { ...payload.dayProductSales };
    this.productSalesHudDirty = true;
    if (typeof payload.storeXp === 'number') {
      const prevLevel = getStoreLevelProgress(this.storeXp).level;
      this.storeXp = Math.max(0, Math.floor(payload.storeXp));
      const nextLevel = getStoreLevelProgress(this.storeXp).level;
      if (nextLevel > prevLevel && action?.kind === 'complete_checkout') {
        this.showToast(`Toko naik ke Level ${nextLevel}! Cek Lisensi & Staf baru di Komputer.`);
      }
    }

    if (Array.isArray(payload.players)) {
      this.coopPlayersList = payload.players;
      this.syncRemotePlayersList(payload.players);
    }

    switch (action?.kind) {
      case 'order_box': {
        const c = action.crate;
        if (c && c.productId in PRODUCTS) {
          this.spawnCrate(c.productId, {
            id: c.id,
            count: c.count,
            x: c.x,
            y: c.y,
            z: c.z,
            rotY: c.rotY,
          });
          soundFX.playPop();
          this.showToast(
            isSelf
              ? `Kotak ${PRODUCTS[c.productId as ProductId].shortName} tiba di Area Gudang!`
              : `${payload.actorName} memesan ${PRODUCTS[c.productId as ProductId].shortName}!`
          );
        }
        break;
      }

      case 'order_boxes': {
        const crates = Array.isArray(action.crates) ? action.crates : [];
        let spawned = 0;
        for (const c of crates) {
          if (c && c.productId in PRODUCTS) {
            this.spawnCrate(c.productId, {
              id: c.id,
              count: c.count,
              x: c.x,
              y: c.y,
              z: c.z,
              rotY: c.rotY,
            });
            spawned++;
          }
        }
        if (spawned > 0) {
          soundFX.playPop();
          this.showToast(
            isSelf
              ? `${spawned} kotak grosir tiba di Area Gudang!`
              : `${payload.actorName} memesan ${spawned} kotak stok!`
          );
        }
        break;
      }

      case 'pickup_crate': {
        const crateIdx = this.crates.findIndex((c) => c.id === action.crateId);
        if (crateIdx !== -1) {
          const crate = this.crates[crateIdx];
          this.scene.remove(crate.group);
          this.disposeEphemeralObject(crate.group);
          const intIdx = this.interactables.indexOf(crate.hitMesh);
          if (intIdx !== -1) this.interactables.splice(intIdx, 1);
          this.crates.splice(crateIdx, 1);
          this.productInstancesDirty = true;
          this.inventoryHudDirty = true;
        }
        if (isSelf && action.crate) {
          this.heldBox = {
            productId: action.crate.productId,
            count: action.crate.count,
            maxCount: action.crate.maxCount,
          };
          this.updateHeldBoxVisual();
          soundFX.playPickup();
          this.showToast(
            `Membawa kotak ${PRODUCTS[this.heldBox.productId].shortName} (${this.heldBox.count} pcs)`
          );
        }
        break;
      }

      case 'drop_crate': {
        const c = action.crate;
        if (c && c.productId in PRODUCTS) {
          this.spawnCrate(c.productId, {
            id: c.id,
            count: c.count,
            x: c.x,
            y: c.y,
            z: c.z,
            rotY: c.rotY,
          });
          const added = this.crates[this.crates.length - 1];
          if (added) this.refreshCrateVisual(added);
        }
        if (isSelf) {
          this.heldBox = null;
          this.updateHeldBoxVisual();
          soundFX.playPickup();
        }
        break;
      }

      case 'place_on_shelf': {
        const slot = this.findSlot(action.shelfIndex, action.slotIndex);
        if (slot && action.productId) {
          if (slot.productId && slot.productId !== action.productId) {
            while (slot.count > 0) this.removeOneItemFromSlot(slot);
          }
          const targetCount = Math.min(slot.maxCount, Number(action.slotCount) || slot.count + 1);
          if (slot.count < targetCount) {
            this.placeItemOnSlot(slot, action.productId, targetCount - slot.count);
          }
        }
        if (isSelf) {
          soundFX.playPop();
          this.heldBox = action.remainingHeld ? { ...action.remainingHeld } : null;
          if (!this.heldBox) {
            this.showToast('Semua barang dari kotak telah dipajang!');
          }
          this.updateHeldBoxVisual();
        }
        break;
      }

      case 'take_from_shelf': {
        const slot = this.findSlot(action.shelfIndex, action.slotIndex);
        if (slot) {
          const targetCount = Math.max(0, Number(action.slotCount) || 0);
          while (slot.count > targetCount) {
            this.removeOneItemFromSlot(slot);
          }
        }
        if (isSelf) {
          this.heldBox = action.nextHeld ? { ...action.nextHeld } : null;
          this.updateHeldBoxVisual();
          soundFX.playPickup();
          const def = PRODUCTS[action.productId as ProductId];
          if (def && this.heldBox) {
            this.showToast(`Mengambil ${def.shortName} ke kotak (${this.heldBox.count}/${this.heldBox.maxCount})`);
          }
        }
        break;
      }

      case 'set_price': {
        const pid = action.productId as ProductId;
        if (pid in PRODUCTS) {
          this.prices[pid] = action.newPrice;
          this.pricesHudDirty = true;
          this.shelfSlots.forEach((slot) => {
            if (slot.productId === pid) this.refreshSlotPriceTag(slot);
          });
          soundFX.playClick();
          this.showToast(
            isSelf
              ? `Harga ${PRODUCTS[pid].shortName} diubah ke ${formatRupiah(action.newPrice)}`
              : `${payload.actorName} ubah harga ${PRODUCTS[pid].shortName} → ${formatRupiah(action.newPrice)}`
          );
        }
        break;
      }

      case 'buy_shelf': {
        const cfg = SHELF_BAYS[action.bayIndex];
        if (cfg) {
          const installed = this.installShelfUnit(action.bayIndex, action.tier);
          const cBox = installed.collider;
          this.crates.forEach((crate) => {
            const cx = crate.group.position.x;
            const cz = crate.group.position.z;
            if (
              cx + 0.36 > cBox.minX &&
              cx - 0.36 < cBox.maxX &&
              cz + 0.36 > cBox.minZ &&
              cz - 0.36 < cBox.maxZ
            ) {
              const safe = this.findSafeCrateDropPositionFor(cx, cz);
              crate.group.position.set(safe.x, 0, safe.z);
              crate.group.updateMatrix();
              crate.group.updateMatrixWorld(true);
              this.productInstancesDirty = true;
            }
          });
          const def = getShelfCatalog(cfg.category)[action.tier as ShelfTier];
          soundFX.playCashRegister();
          this.showToast(
            isSelf
              ? `${def.name} (${def.badge}) dipasang di ${cfg.label}!`
              : `${payload.actorName} memasang ${def.name} di ${cfg.label}!`
          );
        }
        break;
      }

      case 'upgrade_shelf': {
        const bayIndex = Number(action.bayIndex);
        const targetTier = Number(action.targetTier) as ShelfTier;
        const existing = this.installedShelves.find((s) => s.bayIndex === bayIndex);
        const cfg = SHELF_BAYS[bayIndex];
        if (existing && cfg) {
          const savedSlots = existing.slots.map((s) => ({
            slotIndex: s.slotIndex,
            productId: s.productId,
            count: s.count,
          }));
          const customerSlotSnapshot = this.customers.map((cust) => ({
            cust,
            targetIdx:
              cust.targetShelfSlot?.shelfIndex === bayIndex ? cust.targetShelfSlot.slotIndex : null,
            visitedIdxList: Array.from(cust.visitedSlots)
              .filter((s) => s.shelfIndex === bayIndex)
              .map((s) => s.slotIndex),
          }));

          const upgraded = this.installShelfUnit(bayIndex, targetTier);
          savedSlots.forEach((saved) => {
            if (saved.productId && saved.count > 0) {
              const nextSlot = upgraded.slots.find((s) => s.slotIndex === saved.slotIndex);
              if (nextSlot) this.placeItemOnSlot(nextSlot, saved.productId, saved.count);
            }
          });
          customerSlotSnapshot.forEach(({ cust, targetIdx, visitedIdxList }) => {
            if (targetIdx !== null) {
              const mapped = upgraded.slots.find((s) => s.slotIndex === targetIdx);
              if (mapped) cust.targetShelfSlot = mapped;
            }
            visitedIdxList.forEach((vIdx) => {
              const mapped = upgraded.slots.find((s) => s.slotIndex === vIdx);
              if (mapped) cust.visitedSlots.add(mapped);
            });
          });
          const def = getShelfCatalog(cfg.category)[targetTier];
          soundFX.playCashRegister();
          this.showToast(
            isSelf
              ? `${cfg.label} di-upgrade ke ${def.name} (${def.badge})!`
              : `${payload.actorName} upgrade ${cfg.label} ke ${def.name}!`
          );
        }
        break;
      }

      case 'expand_store': {
        const nextLevel = Number(action.expansionLevel);
        if (nextLevel === 1 || nextLevel === 2 || nextLevel === 3) {
          this.expansionLevel = nextLevel;
          this.rebuildStoreStructure();
          this.inventoryHudDirty = true;
          const def = STORE_EXPANSIONS[nextLevel];
          soundFX.playCashRegister();
          this.showToast(
            isSelf
              ? `Toko diperluas ke ${def.name} (${def.areaSqm} m²)!`
              : `${payload.actorName} memperluas toko ke ${def.name}!`
          );
        }
        break;
      }

      case 'move_shelf': {
        const bayIndex = Number(action.bayIndex);
        const x = Number(action.x);
        const z = Number(action.z);
        const rotY = Number(action.rotY);
        const cfg = SHELF_BAYS[bayIndex];
        if (cfg && Number.isFinite(x) && Number.isFinite(z) && Number.isFinite(rotY)) {
          this.applyMovedShelfTransform(bayIndex, x, z, rotY);
          soundFX.playCashRegister();
          this.showToast(
            isSelf
              ? `${cfg.label} dipindahkan ke posisi baru!`
              : `${payload.actorName} memindahkan ${cfg.label}!`
          );
        }
        break;
      }

      case 'reset_layout': {
        this.applyResetShelfLayout();
        soundFX.playClick();
        this.showToast(
          isSelf
            ? 'Tata letak semua rak dikembalikan ke posisi awal.'
            : `${payload.actorName} mereset tata letak rak.`
        );
        break;
      }

      case 'rename_store': {
        this.storeName = sanitizeStoreName(action.storeName || DEFAULT_STORE_NAME);
        this.applyStoreBrandingVisuals();
        soundFX.playClick();
        this.showToast(
          isSelf
            ? `Nama papan toko diubah menjadi "${this.storeName}"!`
            : `${payload.actorName} mengubah nama toko ke "${this.storeName}"!`
        );
        break;
      }

      case 'buy_floor_theme':
      case 'apply_floor_theme': {
        const themeId = action.themeId as FloorThemeId;
        const def = FLOOR_THEME_BY_ID[themeId];
        if (def) {
          if (Array.isArray(action.unlockedFloorThemes)) {
            this.unlockedFloorThemes = action.unlockedFloorThemes.filter(
              (id: FloorThemeId) => id in FLOOR_THEME_BY_ID
            );
          } else if (!this.unlockedFloorThemes.includes(themeId)) {
            this.unlockedFloorThemes = [...this.unlockedFloorThemes, themeId];
          }
          this.floorTheme = themeId;
          this.applyFloorThemeVisual();
          if (action.kind === 'buy_floor_theme') {
            soundFX.playCashRegister();
          } else {
            soundFX.playClick();
          }
          this.showToast(
            isSelf
              ? `Lantai ${def.name} diterapkan!`
              : `${payload.actorName} mengganti lantai ke ${def.name}!`
          );
        }
        break;
      }

      case 'buy_wall_theme':
      case 'apply_wall_theme': {
        const themeId = action.themeId as WallThemeId;
        const def = WALL_THEME_BY_ID[themeId];
        if (def) {
          if (Array.isArray(action.unlockedWallThemes)) {
            this.unlockedWallThemes = action.unlockedWallThemes.filter(
              (id: WallThemeId) => id in WALL_THEME_BY_ID
            );
          } else if (!this.unlockedWallThemes.includes(themeId)) {
            this.unlockedWallThemes = [...this.unlockedWallThemes, themeId];
          }
          this.wallTheme = themeId;
          this.applyWallThemeVisual();
          if (action.kind === 'buy_wall_theme') {
            soundFX.playCashRegister();
          } else {
            soundFX.playClick();
          }
          this.showToast(
            isSelf
              ? `Cat dinding ${def.name} diterapkan!`
              : `${payload.actorName} mengganti cat dinding ke ${def.name}!`
          );
        }
        break;
      }

      case 'buy_decoration':
      case 'toggle_decoration': {
        const decorationId = action.decorationId as DecorationId;
        const def = STORE_DECORATION_BY_ID[decorationId];
        if (Array.isArray(action.ownedDecorations)) {
          this.ownedDecorations = action.ownedDecorations.filter(
            (id: DecorationId) => id in STORE_DECORATION_BY_ID
          );
        }
        if (Array.isArray(action.activeDecorations)) {
          this.activeDecorations = action.activeDecorations.filter(
            (id: DecorationId) => id in STORE_DECORATION_BY_ID
          );
        }
        this.syncDecorationsVisuals();
        if (action.kind === 'buy_decoration') {
          soundFX.playCashRegister();
        } else {
          soundFX.playClick();
        }
        if (def) {
          const active = this.activeDecorations.includes(decorationId);
          this.showToast(
            isSelf
              ? active
                ? `${def.name} dipasang!`
                : `${def.name} disimpan.`
              : `${payload.actorName} ${active ? 'memasang' : 'menyimpan'} ${def.name}.`
          );
        }
        break;
      }

      case 'scan_item': {
        const item = this.beltItems[action.itemIndex];
        if (item && !item.scanned) {
          item.scanned = true;
          item.hitMesh.visible = false;
          item.targetPos.set(action.targetX, action.targetY, action.targetZ);
          soundFX.playBeep();
          this.refreshPosScreen();
          if (this.beltItems.every((i) => i.scanned) && this.activeCustomer) {
            this.activeCustomer.phase = 'paying';
            const methodText =
              this.activeCustomer.paymentMethod === 'cash'
                ? 'Tunai — Klik Laci Kasir!'
                : this.activeCustomer.paymentMethod === 'qris'
                  ? 'QRIS — Scan Stand QRIS!'
                  : 'Kartu — Klik Mesin EDC!';
            this.showToast(`Semua barang dipindai! Pelanggan bayar ${methodText}`);
          }
        }
        break;
      }

      case 'complete_checkout': {
        if (action.method === 'qris') {
          soundFX.playQrisSuccess();
        } else if (action.method === 'card') {
          soundFX.playCardApproved();
        } else {
          soundFX.playCashRegister();
        }
        if (action.method === 'cash') {
          this.cashDrawerBounce = 1;
        }
        this.showToast(
          isSelf
            ? action.method === 'qris'
              ? `Scan QRIS berhasil! +${formatRupiah(action.total)}`
              : `Transaksi selesai! +${formatRupiah(action.total)}`
            : `${payload.actorName} selesaikan kasir +${formatRupiah(action.total)}`
        );

        this.beltItems.forEach((item) => {
          this.checkoutRig.group.remove(item.mesh);
          this.disposeEphemeralObject(item.mesh);
          const idx = this.interactables.indexOf(item.hitMesh);
          if (idx !== -1) this.interactables.splice(idx, 1);
        });
        this.beltItems = [];

        if (this.activeModal === 'cash_register' || this.activeModal === 'card_terminal') {
          this.activeModal = 'none';
        }

        if (this.activeCustomer) {
          const leavingCust = this.activeCustomer;
          this.showCustomerReaction(leavingCust, 'Terima kasih!', 'good', 0.04);
          leavingCust.phase = 'leaving';
          leavingCust.parts.statusMesh.visible = false;
          leavingCust.parts.patienceGroup.visible = false;
          leavingCust.waypoints = [
            new THREE.Vector3(1.8, 0, 2.2),
            this.doorInsidePos.clone(),
            this.doorOutsidePos.clone(),
          ];
          this.activeCustomer = null;
          if (this.coopClient.getRole() !== 'guest') {
            this.advanceCustomerQueue();
          }
        }
        this.refreshPosScreen();
        break;
      }

      case 'toggle_door': {
        this.isStoreClosing = Boolean(action.isStoreClosing);
        this.refreshDoorSign();
        soundFX.playDoorChime();
        this.showToast(
          this.isStoreClosing
            ? `${isSelf ? 'Papan' : `${payload.actorName} ubah papan`} ke TUTUP`
            : `${isSelf ? 'Papan' : `${payload.actorName} ubah papan`} ke BUKA`
        );
        break;
      }

      case 'toggle_fridge_door': {
        const bayIndex = Number(action.bayIndex);
        const isOpen = Boolean(action.isOpen);
        const shelf = this.installedShelves.find((s) => s.bayIndex === bayIndex);
        if (shelf && shelf.category === 'fridge') {
          shelf.doorOpen = isOpen;
          this.syncFridgeSlotVisibility(shelf);
          soundFX.playFridgeDoor(isOpen);
          this.raycastCooldown = 0;
        }
        break;
      }

      case 'toggle_timescale': {
        this.timeScale = action.timeScale === 3 ? 3 : 1;
        soundFX.playClick();
        this.showToast(
          this.timeScale === 3
            ? 'Kecepatan waktu 3x aktif!'
            : 'Kecepatan waktu kembali normal (1x).'
        );
        break;
      }

      case 'close_day': {
        this.isStoreClosing = true;
        this.refreshDoorSign();
        this.clearInputs();
        this.dayOperatingCost = action.operatingCost ?? this.dayOperatingCost;
        this.dayOperatingCostCharged = true;
        if (Array.isArray(action.salesHistory)) {
          this.salesHistory = action.salesHistory.map((r: DailySalesRecord) => ({
            ...r,
            productSales: { ...r.productSales },
          }));
        }
        this.daySummary = action.daySummary ?? null;
        this.activeModal = 'summary';
        if (document.pointerLockElement) {
          document.exitPointerLock();
        }
        soundFX.playClick();
        break;
      }

      case 'unlock_license': {
        if (Array.isArray(action.unlockedLicenses)) {
          const licSet = new Set<LicenseId>(['starter']);
          action.unlockedLicenses.forEach((id: LicenseId) => {
            if (id in LICENSE_BY_ID) licSet.add(id);
          });
          this.unlockedLicenses = Array.from(licSet);
        } else if (action.licenseId && !this.unlockedLicenses.includes(action.licenseId)) {
          this.unlockedLicenses = [...this.unlockedLicenses, action.licenseId];
        }
        const def = LICENSE_BY_ID[action.licenseId as LicenseId];
        soundFX.playCashRegister();
        if (def) {
          this.showToast(
            isSelf
              ? `${def.name} berhasil dibuka!`
              : `${payload.actorName} membuka ${def.name}!`
          );
        }
        break;
      }

      case 'hire_staff': {
        if (Array.isArray(action.hiredStaff)) {
          this.hiredStaff = action.hiredStaff.map((s: HiredStaffState) => ({
            id: s.id,
            active: Boolean(s.active),
          }));
        }
        this.syncWarehouseStaffEntities();
        const def = WAREHOUSE_STAFF_BY_ID[action.staffId as WarehouseStaffId];
        soundFX.playCashRegister();
        if (def) {
          this.showToast(
            isSelf
              ? `${def.name} direkrut untuk mengisi rak!`
              : `${payload.actorName} merekrut ${def.shortName} sebagai Staf Gudang!`
          );
        }
        break;
      }

      case 'toggle_staff': {
        if (this.coopClient.getRole() !== 'guest' && !action.active) {
          const existingStaff = this.staffEntities.get(action.staffId as WarehouseStaffId);
          if (existingStaff?.heldBox && existingStaff.heldBox.count > 0) {
            const dropPos = this.findNextWarehouseCratePos();
            const box = existingStaff.heldBox;
            existingStaff.heldBox = null;
            this.coopClient.sendAction({
              kind: 'staff_drop_crate',
              staffId: existingStaff.id,
              x: dropPos.x,
              y: dropPos.y,
              z: dropPos.z,
              rotY: dropPos.rotY,
              productId: box.productId,
              count: box.count,
              maxCount: box.maxCount,
            });
          }
        }
        if (Array.isArray(action.hiredStaff)) {
          this.hiredStaff = action.hiredStaff.map((s: HiredStaffState) => ({
            id: s.id,
            active: Boolean(s.active),
          }));
        }
        this.syncWarehouseStaffEntities();
        const def = WAREHOUSE_STAFF_BY_ID[action.staffId as WarehouseStaffId];
        soundFX.playClick();
        if (def) {
          this.showToast(
            action.active
              ? `${def.shortName} kembali bertugas di gudang.`
              : `${def.shortName} diistirahatkan sementara.`
          );
        }
        break;
      }

      case 'dismiss_staff': {
        if (this.coopClient.getRole() !== 'guest') {
          const existingStaff = this.staffEntities.get(action.staffId as WarehouseStaffId);
          if (existingStaff?.heldBox && existingStaff.heldBox.count > 0) {
            const dropPos = this.findNextWarehouseCratePos();
            const box = existingStaff.heldBox;
            existingStaff.heldBox = null;
            this.coopClient.sendAction({
              kind: 'staff_drop_crate',
              staffId: existingStaff.id,
              x: dropPos.x,
              y: dropPos.y,
              z: dropPos.z,
              rotY: dropPos.rotY,
              productId: box.productId,
              count: box.count,
              maxCount: box.maxCount,
            });
          }
        }
        if (Array.isArray(action.hiredStaff)) {
          this.hiredStaff = action.hiredStaff.map((s: HiredStaffState) => ({
            id: s.id,
            active: Boolean(s.active),
          }));
        }
        this.syncWarehouseStaffEntities();
        const def = WAREHOUSE_STAFF_BY_ID[action.staffId as WarehouseStaffId];
        soundFX.playClick();
        if (def) {
          this.showToast(`${def.shortName} diberhentikan dari staf gudang.`);
        }
        break;
      }

      case 'staff_pickup_crate': {
        const crateIdx = this.crates.findIndex((c) => c.id === action.crateId);
        if (crateIdx !== -1) {
          const crate = this.crates[crateIdx];
          this.scene.remove(crate.group);
          this.disposeEphemeralObject(crate.group);
          const intIdx = this.interactables.indexOf(crate.hitMesh);
          if (intIdx !== -1) this.interactables.splice(intIdx, 1);
          this.crates.splice(crateIdx, 1);
          this.productInstancesDirty = true;
          this.inventoryHudDirty = true;
        }
        if (this.coopClient.getRole() !== 'guest' && action.crate) {
          const staff = this.staffEntities.get(action.staffId as WarehouseStaffId);
          if (staff) {
            staff.actionCooldown = 0;
            staff.heldBox = {
              productId: action.crate.productId,
              count: action.crate.count,
              maxCount: action.crate.maxCount,
            };
            this.updateStaffHeldBoxVisual(staff, staff.heldBox);
            this.routeStaffToBestShelf(staff);
          }
        }
        break;
      }

      case 'staff_place_on_shelf': {
        const slot = this.findSlot(action.shelfIndex, action.slotIndex);
        if (slot && action.productId) {
          if (slot.productId && slot.productId !== action.productId) {
            while (slot.count > 0) this.removeOneItemFromSlot(slot);
          }
          const targetCount = Math.min(slot.maxCount, Number(action.slotCount) || slot.count + 1);
          if (slot.count < targetCount) {
            this.placeItemOnSlot(slot, action.productId, targetCount - slot.count);
          }
        }
        if (this.coopClient.getRole() !== 'guest') {
          const staff = this.staffEntities.get(action.staffId as WarehouseStaffId);
          if (staff) {
            staff.actionCooldown = 0;
            if (staff.heldBox) {
              const added = Math.max(1, Number(action.added) || 1);
              staff.heldBox.count = Math.max(0, staff.heldBox.count - added);
              if (staff.heldBox.count <= 0) {
                staff.heldBox = null;
                staff.targetShelfSlot = null;
                staff.phase = 'idle';
                staff.statusText = 'Siaga di gudang';
                staff.waypoints = this.buildStaffReturnToWarehousePath(staff.parts.group.position, staff.standbyPos);
              }
              this.updateStaffHeldBoxVisual(staff, staff.heldBox);
            }
          }
        }
        break;
      }

      case 'staff_drop_crate': {
        const c = action.crate;
        if (c && c.productId in PRODUCTS) {
          this.spawnCrate(c.productId, {
            id: c.id,
            count: c.count,
            x: c.x,
            y: c.y,
            z: c.z,
            rotY: c.rotY,
          });
          const added = this.crates[this.crates.length - 1];
          if (added) this.refreshCrateVisual(added);
        }
        if (this.coopClient.getRole() !== 'guest') {
          const staff = this.staffEntities.get(action.staffId as WarehouseStaffId);
          if (staff) {
            staff.actionCooldown = 0;
            staff.heldBox = null;
            this.updateStaffHeldBoxVisual(staff, null);
            staff.phase = 'idle';
            staff.statusText = 'Siaga di gudang';
            staff.waypoints = this.buildStaffReturnToWarehousePath(staff.parts.group.position, staff.standbyPos);
          }
        }
        break;
      }

      case 'next_day': {
        this.day = Number(action.day) || this.day + 1;
        this.dailyEvent = isValidDailyEventId(action.dailyEvent) ? action.dailyEvent : 'normal';
        this.minuteOfDay = 480;
        this.isStoreClosing = false;
        this.timeScale = 1;
        this.dayRevenue = 0;
        this.dayExpenses = 0;
        this.dayOperatingCost = 0;
        this.dayOperatingCostCharged = false;
        this.dayStaffWages = 0;
        this.dayCustomersServed = 0;
        this.dayItemsSold = 0;
        this.dayProductSales = createEmptyProductCounts();
        this.daySummary = null;
        this.customerSpawnTimer = 3;
        this.activeModal = 'none';
        if (action.marketPrices) this.marketPrices = { ...action.marketPrices };
        if (action.wholesalePrices) this.wholesalePrices = { ...action.wholesalePrices };
        if (action.prices) this.prices = { ...action.prices };
        this.pricesHudDirty = true;
        this.shelfSlots.forEach((slot) => {
          if (slot.productId) this.refreshSlotPriceTag(slot);
        });
        this.updateDayLighting();
        this.refreshDoorSign();
        if (this.hasStarted) this.requestLock();
        soundFX.playDoorChime();
        const eventName = DAILY_EVENT_BY_ID[this.dailyEvent]?.name ?? 'Hari Cerah Normal';
        this.showToast(`Hari ke-${this.day} (${eventName}) dimulai bersama tim!`);
        break;
      }
    }

    if (this.coopClient.getRole() !== 'guest') {
      this.saveProgress();
    }
    this.hudDirty = true;
    this.emitHudState();
  }

  private handleCoopCustomerTook(payload: {
    shelfIndex: number;
    slotIndex: number;
    productId: ProductId | null;
    count: number;
  }) {
    const slot = this.findSlot(payload.shelfIndex, payload.slotIndex);
    if (!slot) return;
    while (slot.count > payload.count) {
      this.removeOneItemFromSlot(slot);
    }
    if (payload.count === 0) {
      slot.productId = null;
      this.refreshSlotPriceTag(slot);
    }
    this.hudDirty = true;
  }

  private buildCoopSimSnapshot(): CoopSimSnapshot {
    return {
      minuteOfDay: this.minuteOfDay,
      isStoreClosing: this.isStoreClosing,
      storeRating: this.storeRating,
      storeXp: this.storeXp,
      dailyEvent: this.dailyEvent,
      activeCustomerId: this.activeCustomer?.id ?? null,
      staffMembers: Array.from(this.staffEntities.values()).map((st) => ({
        id: st.id,
        x: Number(st.parts.group.position.x.toFixed(3)),
        y: Number(st.parts.group.position.y.toFixed(3)),
        z: Number(st.parts.group.position.z.toFixed(3)),
        rotY: Number(st.parts.group.rotation.y.toFixed(3)),
        phase: st.phase,
        statusText: st.statusText,
        heldBox: st.heldBox ? { ...st.heldBox } : null,
      })),
      customers: this.customers.map((c) => ({
        id: c.id,
        name: c.name,
        shirtColor: c.shirtColor,
        hairColor: c.hairColor,
        phase: c.phase,
        x: Number(c.parts.group.position.x.toFixed(3)),
        y: Number(c.parts.group.position.y.toFixed(3)),
        z: Number(c.parts.group.position.z.toFixed(3)),
        rotY: Number(c.parts.group.rotation.y.toFixed(3)),
        paymentMethod: c.paymentMethod,
        cashGiven: c.cashGiven,
        queueIndex: c.queueIndex,
        basketProductIds: c.basket.map((b) => b.productId),
        patienceRemaining: Number(c.patienceRemaining.toFixed(2)),
        maxPatience: Number(c.maxPatience.toFixed(2)),
        reactionText: c.reactionTimer > 0 ? c.lastReactionText : undefined,
        reactionTone: c.reactionTimer > 0 ? c.lastReactionTone : undefined,
        reactionTimer: c.reactionTimer > 0 ? Number(c.reactionTimer.toFixed(2)) : undefined,
      })),
      beltItems: this.beltItems.map((b) => ({
        productId: b.productId,
        name: b.name,
        price: b.price,
        scanned: b.scanned,
        targetX: Number(b.targetPos.x.toFixed(3)),
        targetY: Number(b.targetPos.y.toFixed(3)),
        targetZ: Number(b.targetPos.z.toFixed(3)),
      })),
      daySummary: this.daySummary,
    };
  }

  private applyCoopSimSnapshot(snapshot: CoopSimSnapshot) {
    if (this.coopClient.getRole() !== 'guest') return;

    const prevMinute = Math.floor(this.minuteOfDay);
    const prevClosing = this.isStoreClosing;
    const prevEvent = this.dailyEvent;
    const prevRating = this.storeRating;
    const prevXp = this.storeXp;
    const prevCustCount = this.customers.length;
    const prevActiveCustId = this.activeCustomer?.id ?? null;
    const prevBeltCount = this.beltItems.length;

    this.minuteOfDay = snapshot.minuteOfDay;
    if (this.isStoreClosing !== snapshot.isStoreClosing) {
      this.isStoreClosing = snapshot.isStoreClosing;
      this.refreshDoorSign();
    }
    this.storeRating = snapshot.storeRating;
    if (typeof snapshot.storeXp === 'number') {
      this.storeXp = Math.max(0, Math.floor(snapshot.storeXp));
    }
    if (isValidDailyEventId(snapshot.dailyEvent)) {
      this.dailyEvent = snapshot.dailyEvent;
    }
    if (
      Math.floor(this.minuteOfDay) !== prevMinute ||
      prevClosing !== this.isStoreClosing ||
      prevEvent !== this.dailyEvent
    ) {
      this.updateDayLighting();
    }

    if (Array.isArray(snapshot.staffMembers)) {
      const incomingIds = new Set<WarehouseStaffId>();
      snapshot.staffMembers.forEach((snapStaff: CoopStaffSnapshot) => {
        if (!(snapStaff.id in WAREHOUSE_STAFF_BY_ID)) return;
        incomingIds.add(snapStaff.id);
        let staff = this.staffEntities.get(snapStaff.id);
        if (!staff) {
          staff = this.createStaffEntity(snapStaff.id, this.getStaffStandbyPosition(snapStaff.id));
          staff.parts.group.position.set(snapStaff.x, snapStaff.y, snapStaff.z);
          staff.parts.group.rotation.y = snapStaff.rotY;
          this.staffEntities.set(snapStaff.id, staff);
        }
        staff.phase = snapStaff.phase;
        staff.statusText = snapStaff.statusText;
        staff.targetPos = staff.targetPos ?? new THREE.Vector3();
        staff.targetPos.set(snapStaff.x, snapStaff.y, snapStaff.z);
        staff.targetRotY = snapStaff.rotY;
        staff.heldBox = snapStaff.heldBox ? { ...snapStaff.heldBox } : null;
        this.updateStaffHeldBoxVisual(staff, staff.heldBox);
      });
      Array.from(this.staffEntities.keys()).forEach((id) => {
        if (!incomingIds.has(id)) {
          this.removeStaffEntity(id);
        }
      });
    }

    this._incomingCustomerIds.clear();
    for (let i = 0; i < snapshot.customers.length; i++) {
      this._incomingCustomerIds.add(snapshot.customers[i].id);
    }
    for (let i = this.customers.length - 1; i >= 0; i--) {
      if (!this._incomingCustomerIds.has(this.customers[i].id)) {
        const rem = this.customers[i];
        this.releaseCustomerParts(rem.parts);
        this.customers.splice(i, 1);
      }
    }

    snapshot.customers.forEach((sc: CoopCustomerSnapshot) => {
      let cust = this.customers.find((c) => c.id === sc.id);
      if (!cust) {
        const parts = this.acquireCustomerParts(sc.shirtColor, sc.hairColor);
        parts.group.position.set(sc.x, sc.y, sc.z);
        parts.group.rotation.y = sc.rotY;
        this.scene.add(parts.group);
        cust = {
          id: sc.id,
          name: sc.name,
          shirtColor: sc.shirtColor,
          hairColor: sc.hairColor,
          parts,
          phase: sc.phase,
          waypoints: [],
          targetShelfSlot: null,
          visitedSlots: new Set(),
          sawOverpriced: false,
          sawAboveRecommended: false,
          bestPriceTone: null,
          desiredCount: sc.basketProductIds.length || 1,
          basket: sc.basketProductIds.map((pid) => ({
            productId: pid,
            price: this.prices[pid] ?? PRODUCTS[pid].basePrice,
          })),
          waitTimer: 0,
          walkCycle: 0,
          paymentMethod: sc.paymentMethod,
          cashGiven: sc.cashGiven,
          queueIndex: sc.queueIndex,
          reactionTimer: sc.reactionTimer ?? 0,
          maxPatience: sc.maxPatience,
          patienceRemaining: sc.patienceRemaining,
          patienceWarned: false,
          targetPos: new THREE.Vector3(sc.x, sc.y, sc.z),
          targetRotY: sc.rotY,
        };
        this.customers.push(cust);
      }

      cust.phase = sc.phase;
      cust.paymentMethod = sc.paymentMethod;
      cust.cashGiven = sc.cashGiven;
      cust.queueIndex = sc.queueIndex;
      cust.patienceRemaining = sc.patienceRemaining;
      cust.maxPatience = sc.maxPatience;
      cust.targetPos = cust.targetPos ?? new THREE.Vector3();
      cust.targetPos.set(sc.x, sc.y, sc.z);
      cust.targetRotY = sc.rotY;

      // Sync visible basket items
      const shouldHaveBasket =
        cust.phase !== 'at_register' && cust.phase !== 'paying' && cust.phase !== 'leaving';
      const targetBasketCount = shouldHaveBasket ? sc.basketProductIds.length : 0;
      if (cust.parts.basketItemsGroup.children.length !== targetBasketCount) {
        while (cust.parts.basketItemsGroup.children.length > 0) {
          const child = cust.parts.basketItemsGroup.children[0];
          cust.parts.basketItemsGroup.remove(child);
          this.disposeEphemeralObject(child);
        }
        if (shouldHaveBasket) {
          sc.basketProductIds.forEach((pid, idx) => {
            if (pid in PRODUCTS) {
              const mini = this.modelFactory.createProductMesh(pid, 0.55);
              mini.position.set((idx - 1) * 0.08, 0, 0);
              cust!.parts.basketItemsGroup.add(mini);
            }
          });
        }
      }

      cust.parts.statusMesh.visible = cust.phase === 'at_register' || cust.phase === 'paying';

      if (sc.reactionText && sc.reactionTone && sc.reactionText !== cust.lastReactionText) {
        cust.lastReactionText = sc.reactionText;
        cust.lastReactionTone = sc.reactionTone;
        drawReactionBubbleCanvas(cust.parts.reactionCanvas, sc.reactionText, sc.reactionTone);
        cust.parts.reactionTexture.needsUpdate = true;
        cust.parts.reactionSprite.visible = true;
        cust.parts.reactionSprite.position.y = 2.0;
        (cust.parts.reactionSprite.material as THREE.SpriteMaterial).opacity = 1;
        cust.reactionTimer = sc.reactionTimer ?? 2.2;
      }
    });

    // Sync active customer & checkout conveyor belt items
    const nextActiveCust = snapshot.activeCustomerId
      ? this.customers.find((c) => c.id === snapshot.activeCustomerId) ?? null
      : null;
    const prevActiveId = this.activeCustomer?.id ?? null;
    this.activeCustomer = nextActiveCust;

    if (
      prevActiveId !== (nextActiveCust?.id ?? null) ||
      this.beltItems.length !== snapshot.beltItems.length
    ) {
      this.beltItems.forEach((item) => {
        this.checkoutRig.group.remove(item.mesh);
        this.disposeEphemeralObject(item.mesh);
        const idx = this.interactables.indexOf(item.hitMesh);
        if (idx !== -1) this.interactables.splice(idx, 1);
      });
      this.beltItems = snapshot.beltItems.map((bi, idx) => {
        const mesh = this.modelFactory.createProductMesh(bi.productId, 1.0);
        const spot = this.checkoutRig.itemSpots[idx % this.checkoutRig.itemSpots.length].clone();
        mesh.position.set(
          bi.scanned ? bi.targetX : spot.x,
          bi.scanned ? bi.targetY : spot.y,
          bi.scanned ? bi.targetZ : spot.z
        );
        const hitMesh = new THREE.Mesh(
          this.modelFactory.getCheckoutItemHitGeo(),
          this.modelFactory.getHiddenHitMat()
        );
        hitMesh.position.y = 0.17;
        hitMesh.visible = !bi.scanned;
        hitMesh.userData = { interactType: 'checkout_item', checkoutItemIndex: idx };
        mesh.add(hitMesh);

        this.checkoutRig.group.add(mesh);
        mesh.updateMatrixWorld(true);
        this.interactables.push(hitMesh);
        return {
          productId: bi.productId,
          name: bi.name,
          price: bi.price,
          scanned: bi.scanned,
          mesh,
          hitMesh,
          targetPos: new THREE.Vector3(
            bi.scanned ? bi.targetX : spot.x,
            bi.scanned ? bi.targetY : spot.y,
            bi.scanned ? bi.targetZ : spot.z
          ),
        };
      });
      this.refreshPosScreen();
    } else {
      let changed = false;
      snapshot.beltItems.forEach((bi, idx) => {
        const localItem = this.beltItems[idx];
        if (localItem && localItem.scanned !== bi.scanned) {
          localItem.scanned = bi.scanned;
          localItem.hitMesh.visible = !bi.scanned;
          localItem.targetPos.set(bi.targetX, bi.targetY, bi.targetZ);
          changed = true;
        }
      });
      if (changed) this.refreshPosScreen();
    }

    if (snapshot.daySummary && this.activeModal !== 'summary') {
      this.daySummary = snapshot.daySummary;
      this.activeModal = 'summary';
      this.clearInputs();
      if (document.pointerLockElement) document.exitPointerLock();
    }

    if (
      Math.floor(this.minuteOfDay) !== prevMinute ||
      prevClosing !== this.isStoreClosing ||
      prevRating !== this.storeRating ||
      prevXp !== this.storeXp ||
      prevCustCount !== this.customers.length ||
      prevActiveCustId !== (this.activeCustomer?.id ?? null) ||
      prevBeltCount !== this.beltItems.length ||
      Boolean(snapshot.daySummary)
    ) {
      this.hudDirty = true;
    }
  }

  private updateGuestCustomers(delta: number) {
    for (let i = 0; i < this.customers.length; i++) {
      const cust = this.customers[i];
      if (cust.reactionTimer > 0) {
        cust.reactionTimer -= delta;
        cust.parts.reactionSprite.position.y += delta * 0.1;
        if (cust.reactionTimer < 0.6) {
          (cust.parts.reactionSprite.material as THREE.SpriteMaterial).opacity = Math.max(
            0,
            cust.reactionTimer / 0.6
          );
        }
        if (cust.reactionTimer <= 0) {
          cust.parts.reactionSprite.visible = false;
        }
      }

      if (cust.targetPos) {
        const dx = cust.targetPos.x - cust.parts.group.position.x;
        const dz = cust.targetPos.z - cust.parts.group.position.z;
        const dist = Math.hypot(dx, dz);

        cust.parts.group.position.x = THREE.MathUtils.damp(
          cust.parts.group.position.x,
          cust.targetPos.x,
          10,
          delta
        );
        cust.parts.group.position.z = THREE.MathUtils.damp(
          cust.parts.group.position.z,
          cust.targetPos.z,
          10,
          delta
        );

        if (cust.targetRotY !== undefined) {
          let diff =
            ((cust.targetRotY - cust.parts.group.rotation.y + Math.PI) % (Math.PI * 2)) - Math.PI;
          if (diff < -Math.PI) diff += Math.PI * 2;
          cust.parts.group.rotation.y += diff * Math.min(1, delta * 12);
        }

        if (dist > 0.03) {
          cust.walkCycle += delta * 9;
          const swing = Math.sin(cust.walkCycle) * 0.52;
          cust.parts.leftLeg.rotation.x = swing;
          cust.parts.rightLeg.rotation.x = -swing;
          cust.parts.leftArm.rotation.x = -swing * 0.5;
          cust.parts.rightArm.rotation.x = swing * 0.35;
        } else {
          cust.parts.leftLeg.rotation.x = THREE.MathUtils.damp(cust.parts.leftLeg.rotation.x, 0, 10, delta);
          cust.parts.rightLeg.rotation.x = THREE.MathUtils.damp(cust.parts.rightLeg.rotation.x, 0, 10, delta);
          cust.parts.leftArm.rotation.x = THREE.MathUtils.damp(cust.parts.leftArm.rotation.x, 0, 10, delta);
          cust.parts.rightArm.rotation.x = THREE.MathUtils.damp(cust.parts.rightArm.rotation.x, 0, 10, delta);
        }
      }

      if (cust === this.activeCustomer && (cust.phase === 'at_register' || cust.phase === 'paying')) {
        cust.parts.statusMesh.rotation.y += delta * 2.5;
        this.updateCustomerPatienceVisual(cust);
      } else {
        cust.parts.patienceGroup.visible = false;
      }
    }
  }

  public showToast(msg: string) {
    this.toastMessage = msg;
    this.toastTimer = 3.0;
    this.hudDirty = true;
  }

  private onPointerLockChange() {
    const wasLocked = this.isPointerLocked;
    this.isPointerLocked = document.pointerLockElement === this.renderer.domElement;
    if (wasLocked && !this.isPointerLocked && this.hasStarted && this.activeModal === 'none') {
      this.clearInputs();
      this.activeModal = 'paused';
      this.saveProgress();
    }
    this.hudDirty = true;
    this.emitHudState();
  }

  private onPointerLockError() {
    this.pointerLockSupported = false;
    this.isPointerLocked = false;
    this.hudDirty = true;
  }

  private onResize() {
    if (!this.container || !this.renderer || !this.camera) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const aspect = w / Math.max(1, h);
    this.camera.fov = aspect < 0.85 ? 78 : 68;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    const { maxDpr } = this.getDprBounds();
    this.currentMaxDpr = maxDpr;
    this.forceRenderFrames = Math.max(this.forceRenderFrames, 2);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : this.currentMaxDpr);
    this.renderer.setSize(w, h, false);
  }

  private onKeyDown(e: KeyboardEvent) {
    this.keys[e.code] = true;

    if (!this.hasStarted) return;

    if (e.code === 'Escape' && this.movingShelf && this.activeModal === 'none') {
      this.cancelMovingShelf();
      return;
    }

    if (e.code === 'Escape' && this.activeModal !== 'none' && this.activeModal !== 'summary') {
      this.closeModal(true);
      return;
    }

    if (e.code === 'KeyP') {
      if (this.activeModal === 'paused') {
        this.closeModal(true);
      } else if (this.activeModal === 'none') {
        this.cancelMovingShelf(true);
        this.openPauseMenu();
      }
      return;
    }

    if (e.code === 'KeyF') {
      if (this.activeModal === 'none') {
        this.toggleTimeScale();
      }
      return;
    }

    if (e.code === 'KeyT') {
      if (this.activeModal === 'none' && this.isStoreClosing) {
        this.closeDayEarly();
      }
      return;
    }

    if (this.activeModal !== 'none') return;

    if (this.movingShelf) {
      if (e.code === 'KeyR') {
        this.rotateMovingShelf();
      } else if (e.code === 'KeyB') {
        this.cancelMovingShelf();
      }
      return;
    }

    if (e.code === 'KeyE') {
      this.handleInteractSecondary();
    } else if (e.code === 'KeyR') {
      this.handleTakeFromShelf();
    } else if (e.code === 'KeyB') {
      if (this.currentHover?.shelfIndex !== undefined && !this.heldBox) {
        this.startMovingShelf(this.currentHover.shelfIndex);
      } else if (this.heldBox) {
        soundFX.playError();
        this.showToast('Taruh kotak dulu [G / Klik Kanan] sebelum memindahkan rak.');
      }
    } else if (e.code === 'KeyG' || e.code === 'KeyQ') {
      this.dropHeldBox();
    }
  }

  private onKeyUp(e: KeyboardEvent) {
    this.keys[e.code] = false;
  }

  private onMouseMove(e: MouseEvent) {
    if (!this.hasStarted || this.activeModal !== 'none') return;
    if (performance.now() - this.lastTouchTimestamp < 500) return;

    if (this.isPointerLocked) {
      const sensitivity = 0.0022;
      this.yaw -= e.movementX * sensitivity;
      this.pitch -= e.movementY * sensitivity;
      this.pitch = THREE.MathUtils.clamp(this.pitch, -1.35, 1.35);
      this.targetYaw = this.yaw;
      this.targetPitch = this.pitch;
      this.camera.rotation.set(this.pitch, this.yaw, 0);
    } else if (this.isDraggingLook) {
      const dx = e.clientX - this.lastDragX;
      const dy = e.clientY - this.lastDragY;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      const sensitivity = 0.004;
      this.yaw -= dx * sensitivity;
      this.pitch -= dy * sensitivity;
      this.pitch = THREE.MathUtils.clamp(this.pitch, -1.35, 1.35);
      this.targetYaw = this.yaw;
      this.targetPitch = this.pitch;
      this.camera.rotation.set(this.pitch, this.yaw, 0);
    }
  }

  private onMouseDown(e: MouseEvent) {
    if (!this.hasStarted || this.activeModal !== 'none') return;
    if (performance.now() - this.lastTouchTimestamp < 500) return;
    soundFX.unlock();

    if (e.button === 0) {
      if (!this.isPointerLocked && this.pointerLockSupported && !this.isTouchMode) {
        this.requestLock();
      }
      if (!this.isPointerLocked) {
        this.isDraggingLook = true;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
      }
      if (this.movingShelf) {
        this.confirmMovingShelf();
      } else {
        this.handlePrimaryAction();
      }
    } else if (e.button === 2) {
      if (this.movingShelf) {
        this.cancelMovingShelf();
      } else {
        this.dropHeldBox();
      }
    }
  }

  private onMouseUp() {
    this.isDraggingLook = false;
  }

  private onTouchStart(e: TouchEvent) {
    if (!this.hasStarted || this.activeModal !== 'none') return;
    this.lastTouchTimestamp = performance.now();
    soundFX.unlock();
    if (!this.isTouchMode) {
      this.isTouchMode = true;
      this.pointerLockSupported = false;
      this.hudDirty = true;
    }

    if (this.activeLookTouchId === null && e.changedTouches.length > 0) {
      const t = e.changedTouches[0];
      this.activeLookTouchId = t.identifier;
      this.lastTouchX = t.clientX;
      this.lastTouchY = t.clientY;
      this.lookTouchStartX = t.clientX;
      this.lookTouchStartY = t.clientY;
      this.lookTouchStartTime = performance.now();
      this.lookTouchMoved = false;
    }
  }

  private onTouchMove(e: TouchEvent) {
    if (!this.hasStarted || this.activeModal !== 'none') return;
    this.lastTouchTimestamp = performance.now();

    if (this.activeLookTouchId === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === this.activeLookTouchId) {
        const dx = THREE.MathUtils.clamp(t.clientX - this.lastTouchX, -120, 120);
        const dy = THREE.MathUtils.clamp(t.clientY - this.lastTouchY, -120, 120);
        this.lastTouchX = t.clientX;
        this.lastTouchY = t.clientY;

        if (
          !this.lookTouchMoved &&
          Math.hypot(t.clientX - this.lookTouchStartX, t.clientY - this.lookTouchStartY) > 14
        ) {
          this.lookTouchMoved = true;
        }

        const sensitivity = 0.0054 * this.touchSensitivity;
        this.targetYaw -= dx * sensitivity;
        this.targetPitch = THREE.MathUtils.clamp(
          this.targetPitch - dy * sensitivity,
          -1.35,
          1.35
        );
        break;
      }
    }
  }

  private onTouchEnd(e: TouchEvent) {
    if (this.activeLookTouchId === null) return;
    this.lastTouchTimestamp = performance.now();

    let foundEnded = false;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === this.activeLookTouchId) {
        foundEnded = true;
        const wasMoved = this.lookTouchMoved;
        this.activeLookTouchId = null;
        this.lookTouchMoved = false;
        this.raycastCooldown = 0;
        if (
          this.hasStarted &&
          this.activeModal === 'none' &&
          !this.movingShelf &&
          !wasMoved &&
          performance.now() - this.lookTouchStartTime < 320
        ) {
          const rect = this.renderer.domElement.getBoundingClientRect();
          const tapped = this.resolveTouchTapTarget(t.clientX, t.clientY, rect);
          if (tapped) {
            this.handlePrimaryAction(tapped);
          } else if (this.currentHover) {
            this.handlePrimaryAction(this.currentHover);
          }
        }
        break;
      }
    }
    if (!foundEnded) {
      let stillActive = false;
      for (let i = 0; i < e.touches.length; i++) {
        if (e.touches[i].identifier === this.activeLookTouchId) {
          stillActive = true;
          break;
        }
      }
      if (!stillActive) {
        this.activeLookTouchId = null;
        this.lookTouchMoved = false;
        this.raycastCooldown = 0;
      }
    }
  }

  private handlePrimaryAction(targetOverride?: HoverTarget | null) {
    const target = targetOverride ?? this.currentHover;
    if (!target) return;

    switch (target.type) {
      case 'crate': {
        if (this.heldBox) {
          soundFX.playError();
          this.showToast('Tangan penuh! Tekan [G] atau Klik Kanan untuk taruh kotak.');
          return;
        }
        if (this.coopClient.isActiveCoop()) {
          if (target.crateId) {
            this.coopClient.sendAction({ kind: 'pickup_crate', crateId: target.crateId });
          }
          return;
        }
        const crateIdx = this.crates.findIndex((c) => c.id === target.crateId);
        if (crateIdx === -1) return;
        const crate = this.crates[crateIdx];
        this.heldBox = {
          productId: crate.productId,
          count: crate.count,
          maxCount: crate.maxCount,
        };
        // Remove crate from world
        this.scene.remove(crate.group);
        this.disposeEphemeralObject(crate.group);
        const intIdx = this.interactables.indexOf(crate.hitMesh);
        if (intIdx !== -1) this.interactables.splice(intIdx, 1);
        this.crates.splice(crateIdx, 1);
        this.productInstancesDirty = true;
        this.inventoryHudDirty = true;

        this.updateHeldBoxVisual();
        soundFX.playPickup();
        this.saveProgress();
        this.showToast(`Membawa kotak ${PRODUCTS[this.heldBox.productId].shortName} (${this.heldBox.count} pcs)`);
        this.hudDirty = true;
        break;
      }

      case 'shelf_slot': {
        if (!this.heldBox) {
          const slot = this.findSlot(target.shelfIndex, target.slotIndex);
          if (slot && slot.productId && slot.count > 0) {
            if (this.isTouchMode) {
              this.openPriceEditorForHover(target);
            } else {
              this.handleTakeFromShelf(target);
            }
          } else {
            this.showToast('Ambil kotak barang di Area Gudang terlebih dahulu!');
          }
          return;
        }
        const slot = this.findSlot(target.shelfIndex, target.slotIndex);
        if (!slot) return;
        const heldDef = PRODUCTS[this.heldBox.productId];
        if (!canPlaceProductInShelfCategory(this.heldBox.productId, slot.category)) {
          soundFX.playError();
          this.showToast(
            slot.category === 'fridge'
              ? `${heldDef.shortName} bukan minuman! Kulkas khusus semua jenis minuman.`
              : heldDef.category === 'fridge'
                ? `${heldDef.shortName} adalah minuman! Wajib ditaruh di Kulkas.`
                : slot.category === 'fruit'
                  ? `${heldDef.shortName} bukan buah! Taruh di Rak Umum.`
                  : `${heldDef.shortName} adalah buah! Taruh di Rak Buah.`
          );
          return;
        }
        if (slot.productId && slot.productId !== this.heldBox.productId && slot.count > 0) {
          soundFX.playError();
          this.showToast(`Slot ini sudah berisi ${PRODUCTS[slot.productId].shortName}!`);
          return;
        }
        if (slot.count >= slot.maxCount) {
          soundFX.playError();
          this.showToast(`Slot rak ini sudah penuh (maks ${slot.maxCount} pcs)!`);
          return;
        }

        if (this.coopClient.isActiveCoop()) {
          this.coopClient.sendAction({
            kind: 'place_on_shelf',
            shelfIndex: slot.shelfIndex,
            slotIndex: slot.slotIndex,
            productId: this.heldBox.productId,
          });
          return;
        }

        const ok = this.placeItemOnSlot(slot, this.heldBox.productId, 1);
        if (ok) {
          soundFX.playPop();
          this.heldBox.count -= 1;
          if (this.heldBox.count <= 0) {
            this.heldBox = null;
            this.showToast('Semua barang dari kotak telah dipajang!');
          }
          this.updateHeldBoxVisual();
          this.saveProgress();
          this.hudDirty = true;
        }
        break;
      }

      case 'price_tag': {
        this.openPriceEditorForHover(target);
        break;
      }

      case 'computer': {
        this.openComputerModal();
        break;
      }

      case 'checkout_item': {
        const idx = target.checkoutItemIndex;
        if (idx === undefined) return;
        const item = this.beltItems[idx];
        if (!item || item.scanned) return;
        const targetX = 0.22 + (idx % 3) * 0.16;
        const targetY = 0.935;
        const targetZ = -0.22 + Math.floor(idx / 3) * 0.12;
        if (this.coopClient.isActiveCoop()) {
          this.coopClient.sendAction({
            kind: 'scan_item',
            itemIndex: idx,
            targetX,
            targetY,
            targetZ,
          });
          return;
        }
        item.scanned = true;
        item.hitMesh.visible = false;
        // Slide item across scanner toward bagging area on customer side (never covering cash drawer / EDC)
        item.targetPos.set(targetX, targetY, targetZ);
        soundFX.playBeep();
        this.refreshPosScreen();

        if (this.beltItems.every((i) => i.scanned) && this.activeCustomer) {
          this.activeCustomer.phase = 'paying';
          const methodText =
            this.activeCustomer.paymentMethod === 'cash'
              ? 'Tunai — Klik Laci Kasir!'
              : this.activeCustomer.paymentMethod === 'qris'
                ? 'QRIS — Scan Stand QRIS!'
                : 'Kartu — Klik Mesin EDC!';
          this.showToast(`Semua barang dipindai! Pelanggan bayar ${methodText}`);
        }
        this.hudDirty = true;
        break;
      }

      case 'cash_drawer': {
        this.completeCheckoutPayment('cash');
        break;
      }

      case 'card_terminal': {
        this.completeCheckoutPayment('card');
        break;
      }

      case 'qris_stand': {
        this.completeCheckoutPayment('qris');
        break;
      }

      case 'door_sign': {
        this.toggleDoorSign();
        break;
      }

      case 'fridge_door': {
        if (target.shelfIndex !== undefined) {
          this.toggleFridgeDoor(target.shelfIndex);
        }
        break;
      }
    }
  }

  private handleInteractSecondary() {
    if (!this.currentHover) return;
    if (this.currentHover.type === 'computer') {
      this.openComputerModal();
    } else if (
      this.currentHover.type === 'price_tag' ||
      this.currentHover.type === 'shelf_slot'
    ) {
      this.openPriceEditorForHover();
    } else if (this.currentHover.type === 'cash_drawer') {
      this.completeCheckoutPayment('cash');
    } else if (this.currentHover.type === 'card_terminal') {
      this.completeCheckoutPayment('card');
    } else if (this.currentHover.type === 'qris_stand') {
      this.completeCheckoutPayment('qris');
    } else if (this.currentHover.type === 'door_sign') {
      this.toggleDoorSign();
    } else if (this.currentHover.type === 'fridge_door' && this.currentHover.shelfIndex !== undefined) {
      this.toggleFridgeDoor(this.currentHover.shelfIndex);
    }
  }

  private syncFridgeSlotVisibility(shelf: InstalledShelfEntity) {
    if (shelf.category !== 'fridge') return;
    const isVisible = Boolean(shelf.doorOpen || (shelf.customerOpenTimer ?? 0) > 0);
    if (shelf.lastSlotVisible === isVisible) return;
    shelf.lastSlotVisible = isVisible;
    for (let i = 0; i < shelf.slots.length; i++) {
      shelf.slots[i].hitMesh.visible = isVisible;
    }
  }

  private toggleFridgeDoor(bayIndex: number) {
    const shelf = this.installedShelves.find((s) => s.bayIndex === bayIndex);
    if (!shelf || shelf.category !== 'fridge') return;
    const nextOpen = !shelf.doorOpen;
    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({
        kind: 'toggle_fridge_door',
        bayIndex,
        isOpen: nextOpen,
      });
      return;
    }
    shelf.doorOpen = nextOpen;
    this.syncFridgeSlotVisibility(shelf);
    soundFX.playFridgeDoor(nextOpen);
    this.raycastCooldown = 0;
    this.hudDirty = true;
  }

  private updateFridgeDoors(delta: number) {
    for (let i = 0; i < this.installedShelves.length; i++) {
      const shelf = this.installedShelves[i];
      if (shelf.category !== 'fridge' || !shelf.doorPivot) continue;

      if ((shelf.customerOpenTimer ?? 0) > 0) {
        shelf.customerOpenTimer = Math.max(0, (shelf.customerOpenTimer ?? 0) - delta);
      }

      const effectiveOpen = Boolean(shelf.doorOpen || (shelf.customerOpenTimer ?? 0) > 0);
      this.syncFridgeSlotVisibility(shelf);

      const targetAngle = effectiveOpen ? (shelf.doorPivotRight ? -1.6 : -1.72) : 0;
      const curAngle = shelf.doorAngle ?? 0;
      if (Math.abs(curAngle - targetAngle) < 0.002) {
        if (curAngle !== targetAngle) {
          shelf.doorAngle = targetAngle;
          shelf.doorPivot.rotation.y = targetAngle;
          shelf.doorPivot.updateMatrixWorld(true);
          if (shelf.doorPivotRight) {
            shelf.doorPivotRight.rotation.y = -targetAngle;
            shelf.doorPivotRight.updateMatrixWorld(true);
          }
        }
        continue;
      }

      const nextAngle = THREE.MathUtils.damp(curAngle, targetAngle, 11, delta);
      shelf.doorAngle = nextAngle;
      shelf.doorPivot.rotation.y = nextAngle;
      shelf.doorPivot.updateMatrixWorld(true);
      if (shelf.doorPivotRight) {
        shelf.doorPivotRight.rotation.y = -nextAngle;
        shelf.doorPivotRight.updateMatrixWorld(true);
      }
    }
  }

  private openComputerModal() {
    this.cancelMovingShelf(true);
    soundFX.playClick();
    this.clearInputs();
    this.activeModal = 'computer';
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.hudDirty = true;
    this.emitHudState();
  }

  private openPriceEditorForHover(targetOverride?: HoverTarget | null) {
    const target = targetOverride ?? this.currentHover;
    const slot = this.findSlot(target?.shelfIndex, target?.slotIndex);
    if (!slot || !slot.productId) {
      this.showToast('Slot masih kosong — isi barang dulu untuk atur harga.');
      return;
    }
    soundFX.playClick();
    this.clearInputs();
    this.editingPriceProduct = slot.productId;
    this.activeModal = 'price';
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.hudDirty = true;
    this.emitHudState();
  }

  private handleTakeFromShelf(targetOverride?: HoverTarget | null) {
    const target = targetOverride ?? this.currentHover;
    if (!target || (target.type !== 'shelf_slot' && target.type !== 'price_tag')) return;

    const slot = this.findSlot(target.shelfIndex, target.slotIndex);
    if (!slot || !slot.productId || slot.count <= 0) {
      soundFX.playError();
      this.showToast('Slot rak ini kosong.');
      return;
    }

    const slotProductId = slot.productId;
    const def = PRODUCTS[slotProductId];

    if (this.heldBox) {
      if (this.heldBox.productId !== slotProductId) {
        soundFX.playError();
        this.showToast(`Kotak di tangan berisi ${PRODUCTS[this.heldBox.productId].shortName}, tidak cocok!`);
        return;
      }
      if (this.heldBox.count >= this.heldBox.maxCount) {
        soundFX.playError();
        this.showToast(`Kotak sudah penuh (maks ${this.heldBox.maxCount} pcs)!`);
        return;
      }
    }

    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({
        kind: 'take_from_shelf',
        shelfIndex: slot.shelfIndex,
        slotIndex: slot.slotIndex,
      });
      return;
    }

    if (this.heldBox) {
      const taken = this.removeOneItemFromSlot(slot);
      if (!taken) return;
      this.heldBox.count += 1;
    } else {
      const taken = this.removeOneItemFromSlot(slot);
      if (!taken) return;
      this.heldBox = {
        productId: taken,
        count: 1,
        maxCount: def.itemsPerBox,
      };
    }

    this.updateHeldBoxVisual();
    soundFX.playPickup();
    this.saveProgress();

    if (slot.count === 0) {
      this.showToast(`Slot dikosongkan · ${def.shortName} masuk ke kotak (${this.heldBox.count}/${this.heldBox.maxCount})`);
    } else {
      this.showToast(`Mengambil 1 ${def.shortName} ke kotak (${this.heldBox.count}/${this.heldBox.maxCount})`);
    }
    this.hudDirty = true;
  }

  private findSafeCrateDropPosition(): { x: number; z: number } {
    return this.findSafeCrateDropPositionFor(this.playerPos.x, this.playerPos.z, this.yaw);
  }

  private findSafeCrateDropPositionFor(
    originX: number,
    originZ: number,
    facingYaw = 0
  ): { x: number; z: number } {
    const minX = -7.0;
    const maxX = 7.0;
    const minZ = this.getStoreZMin() + 0.5;
    const maxZ = 6.0;
    const crateRadius = 0.4;

    const isClearOfFurniture = (x: number, z: number) =>
      x >= minX &&
      x <= maxX &&
      z >= minZ &&
      z <= maxZ &&
      !this.collidesWithAny(x, z, crateRadius);

    const isClearOfCrates = (x: number, z: number) =>
      !this.crates.some(
        (c) =>
          c.group.position.y < 0.2 &&
          Math.abs(c.group.position.x - x) < 0.58 &&
          Math.abs(c.group.position.z - z) < 0.52
      );

    const distances = [1.05, 0.78, 1.35, 1.8];
    const angleOffsets = [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4, 2.1, -2.1, Math.PI];

    // Pass 1: find spot clear of walls, furniture colliders, and existing floor crates
    for (const dist of distances) {
      for (const offset of angleOffsets) {
        const angle = facingYaw + offset;
        const cx = originX - Math.sin(angle) * dist;
        const cz = originZ - Math.cos(angle) * dist;
        if (isClearOfFurniture(cx, cz) && isClearOfCrates(cx, cz)) {
          return { x: cx, z: cz };
        }
      }
    }

    // Pass 2: if floor is crowded with crates, still guarantee no furniture/wall clipping
    for (const dist of [1.0, 0.72, 1.5]) {
      for (const offset of angleOffsets) {
        const angle = facingYaw + offset;
        const cx = originX - Math.sin(angle) * dist;
        const cz = originZ - Math.cos(angle) * dist;
        if (isClearOfFurniture(cx, cz)) {
          return { x: cx, z: cz };
        }
      }
    }

    // Final fallback: warehouse drop zone / player floor position
    if (isClearOfFurniture(this.playerPos.x, this.playerPos.z)) {
      return {
        x: THREE.MathUtils.clamp(this.playerPos.x, minX, maxX),
        z: THREE.MathUtils.clamp(this.playerPos.z, minZ, maxZ),
      };
    }
    return { x: -5.2, z: 4.1 };
  }

  private dropHeldBox() {
    if (!this.heldBox) return;
    // Place held box on a collision-free floor spot near the player
    const { x: dropX, z: dropZ } = this.findSafeCrateDropPosition();

    if (this.coopClient.isActiveCoop()) {
      this.coopClient.sendAction({
        kind: 'drop_crate',
        x: dropX,
        y: 0,
        z: dropZ,
        rotY: this.yaw,
        productId: this.heldBox.productId,
        count: this.heldBox.count,
        maxCount: this.heldBox.maxCount,
      });
      return;
    }

    const group = this.modelFactory.createCrateMesh(this.heldBox.productId, this.heldBox.count, true);
    group.position.set(dropX, 0, dropZ);
    group.rotation.y = this.yaw;

    const id = `crate_${this.nextCrateId++}`;
    const hitMesh = new THREE.Mesh(
      this.modelFactory.getCrateHitGeo(),
      this.modelFactory.getHiddenHitMat()
    );
    hitMesh.position.y = 0.24;
    hitMesh.userData = { interactType: 'crate', crateId: id };
    group.add(hitMesh);

    this.scene.add(group);
    group.updateMatrixWorld(true);
    this.interactables.push(hitMesh);

    this.crates.push({
      id,
      productId: this.heldBox.productId,
      count: this.heldBox.count,
      maxCount: this.heldBox.maxCount,
      group,
      hitMesh,
    });
    this.productInstancesDirty = true;
    this.inventoryHudDirty = true;

    this.heldBox = null;
    this.updateHeldBoxVisual();
    soundFX.playPickup();
    this.saveProgress();
    this.hudDirty = true;
  }

  private findSlot(shelfIndex?: number, slotIndex?: number): ShelfSlotRef | undefined {
    if (shelfIndex === undefined || slotIndex === undefined) return undefined;
    return this.shelfSlotLookup.get(shelfIndex * 32 + slotIndex);
  }

  private updatePlayerMovement(delta: number) {
    if (!this.hasStarted || this.activeModal !== 'none') {
      this.playerVelX = 0;
      this.playerVelZ = 0;
      return;
    }

    const keyZ =
      (this.keys['KeyW'] || this.keys['ArrowUp'] ? 1 : 0) -
      (this.keys['KeyS'] || this.keys['ArrowDown'] ? 1 : 0);
    const keyX =
      (this.keys['KeyD'] || this.keys['ArrowRight'] ? 1 : 0) -
      (this.keys['KeyA'] || this.keys['ArrowLeft'] ? 1 : 0);

    const moveX = THREE.MathUtils.clamp(keyX + this.touchMoveX, -1, 1);
    const moveZ = THREE.MathUtils.clamp(keyZ + this.touchMoveZ, -1, 1);

    let targetVx = 0;
    let targetVz = 0;
    const rawMag = Math.hypot(moveX, moveZ);

    if (rawMag >= 0.02) {
      const inputMag = Math.min(1, rawMag);
      const baseSpeed = this.keys['ShiftLeft'] || this.keys['ShiftRight'] ? 5.2 : 3.8;
      const speed = baseSpeed * inputMag;

      _forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      _right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

      _moveDir.set(0, 0, 0);
      _moveDir.addScaledVector(_forward, moveZ);
      _moveDir.addScaledVector(_right, moveX);
      if (_moveDir.lengthSq() > 0) _moveDir.normalize();

      targetVx = _moveDir.x * speed;
      targetVz = _moveDir.z * speed;
    }

    this.playerVelX = THREE.MathUtils.damp(this.playerVelX, targetVx, 24, delta);
    this.playerVelZ = THREE.MathUtils.damp(this.playerVelZ, targetVz, 24, delta);

    const actualSpeed = Math.hypot(this.playerVelX, this.playerVelZ);
    if (actualSpeed < 0.005 && targetVx === 0 && targetVz === 0) {
      this.playerVelX = 0;
      this.playerVelZ = 0;
      this.heldBoxAnchor.position.y = THREE.MathUtils.damp(this.heldBoxAnchor.position.y, -0.34, 10, delta);
      return;
    }

    const stepX = this.playerVelX * delta;
    const stepZ = this.playerVelZ * delta;

    // Axis-separated AABB collision resolution for smooth wall/shelf sliding
    const r = 0.38;
    const nextX = THREE.MathUtils.clamp(this.playerPos.x + stepX, -7.4 + r, 7.4 - r);
    if (!this.collidesWithAny(nextX, this.playerPos.z, r)) {
      this.playerPos.x = nextX;
    } else {
      this.playerVelX = 0;
    }

    const nextZ = THREE.MathUtils.clamp(
      this.playerPos.z + stepZ,
      this.getStoreZMin() + 0.1 + r,
      6.4 - r
    );
    if (!this.collidesWithAny(this.playerPos.x, nextZ, r)) {
      this.playerPos.z = nextZ;
    } else {
      this.playerVelZ = 0;
    }

    this.camera.position.copy(this.playerPos);

    // Subtle walk bob on held box
    if (this.heldBox) {
      const bobWeight = Math.min(1, actualSpeed / 3.8);
      if (bobWeight > 0.05) {
        this.heldBoxBobTime += delta * 9 * bobWeight;
        this.heldBoxAnchor.position.y = -0.34 + Math.sin(this.heldBoxBobTime) * 0.015 * bobWeight;
      } else {
        this.heldBoxAnchor.position.y = THREE.MathUtils.damp(this.heldBoxAnchor.position.y, -0.34, 10, delta);
      }
    }
  }

  private collidesWithAny(x: number, z: number, radius: number): boolean {
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      if (
        x + radius > c.minX &&
        x - radius < c.maxX &&
        z + radius > c.minZ &&
        z - radius < c.maxZ
      ) {
        return true;
      }
    }
    return false;
  }

  private updateRaycaster(delta: number) {
    if (!this.hasStarted || this.activeModal !== 'none') {
      if (this.currentHover !== null) {
        this.currentHover = null;
        this.hudDirty = true;
      }
      return;
    }

    if (this.isTouchMode && this.activeLookTouchId !== null && this.lookTouchMoved) {
      return;
    }
    this.raycastCooldown -= delta;
    if (this.raycastCooldown > 0) return;
    if (this.isTouchMode) {
      const moveSpeed = Math.hypot(this.playerVelX, this.playerVelZ);
      this.raycastCooldown = moveSpeed > 2.2 ? 0.12 : 0.075;
    } else {
      this.raycastCooldown = 0.045;
    }

    const vw = this.container?.clientWidth || window.innerWidth || 1;
    const vh = this.container?.clientHeight || window.innerHeight || 1;
    const isSmallViewport = Math.min(vw, vh) < 640;
    const useTolerantCenter = this.isTouchMode || isSmallViewport;

    let nextHover = this.raycastHoverTarget(_centerNDC, 3.8, useTolerantCenter);
    if (!nextHover && useTolerantCenter && !this.movingShelf) {
      const haloPx = isSmallViewport ? 20 : 14;
      let bestScore = -1;
      for (let i = 0; i < 4; i++) {
        const dir = _TAP_RING_DIRS[i * 2];
        _sampleNDC.set((dir[0] * haloPx * 2) / vw, (dir[1] * haloPx * 2) / vh);
        const candidate = this.raycastHoverTarget(_sampleNDC, 3.8, true);
        if (candidate) {
          const score = this.scoreTapCandidate(candidate, 0);
          if (score > bestScore) {
            bestScore = score;
            nextHover = candidate;
          }
        }
      }
      if (!nextHover && this.activeCustomer && this.beltItems.some((b) => !b.scanned)) {
        nextHover = this.findNearestCheckoutItemScreenTarget(
          vw / 2,
          vh / 2,
          0,
          0,
          vw,
          vh,
          isSmallViewport ? 48 : 34,
          3.8
        );
      }
    }

    const prev = this.currentHover;
    const hoverChanged =
      (prev === null) !== (nextHover === null) ||
      (prev !== null &&
        nextHover !== null &&
        (prev.type !== nextHover.type ||
          prev.prompt !== nextHover.prompt ||
          prev.secondaryPrompt !== nextHover.secondaryPrompt ||
          Boolean(prev.canTakeFromShelf) !== Boolean(nextHover.canTakeFromShelf) ||
          Boolean(prev.fridgeDoorOpen) !== Boolean(nextHover.fridgeDoorOpen)));
    if (hoverChanged) {
      this.currentHover = nextHover;
      this.hudDirty = true;
    }
  }

  private buildShelfSlotHoverTarget(slot: ShelfSlotRef): HoverTarget {
    const canTake = Boolean(
      slot.productId &&
        slot.count > 0 &&
        (!this.heldBox ||
          (this.heldBox.productId === slot.productId &&
            this.heldBox.count < this.heldBox.maxCount))
    );

    if (this.heldBox) {
      const heldDef = PRODUCTS[this.heldBox.productId];
      const categoryMismatch = !canPlaceProductInShelfCategory(
        this.heldBox.productId,
        slot.category
      );
      let secondaryPrompt: string | undefined;
      if (slot.productId) {
        if (canTake) {
          secondaryPrompt = this.isTouchMode
            ? 'Ambil ke Kotak / Ubah Harga'
            : '[R] Ambil dari Rak · [E] Ubah Harga';
        } else {
          secondaryPrompt = this.isTouchMode
            ? 'Ketuk tombol Harga untuk ubah'
            : '[E] Ubah Harga';
        }
      }
      return {
        type: 'shelf_slot',
        shelfIndex: slot.shelfIndex,
        slotIndex: slot.slotIndex,
        canTakeFromShelf: canTake,
        prompt: categoryMismatch
          ? slot.category === 'fridge'
            ? `Kulkas Khusus Minuman (${heldDef.shortName} ditolak)`
            : heldDef.category === 'fridge'
              ? `Wajib Taruh di Kulkas (${heldDef.shortName} khusus Kulkas)`
              : slot.category === 'fruit'
                ? `Khusus Rak Buah (${heldDef.shortName} untuk Rak Umum)`
                : `Khusus Rak Umum (${heldDef.shortName} untuk Rak Buah)`
          : this.isTouchMode
            ? `Taruh ${heldDef.shortName} (Sisa: ${this.heldBox.count})`
            : `[Klik Kiri] Taruh ${heldDef.shortName} ke ${slot.category === 'fridge' ? 'Kulkas' : 'Rak'} (Sisa Kotak: ${this.heldBox.count})`,
        secondaryPrompt,
      };
    }

    if (slot.productId) {
      const def = PRODUCTS[slot.productId];
      return {
        type: 'shelf_slot',
        shelfIndex: slot.shelfIndex,
        slotIndex: slot.slotIndex,
        productId: slot.productId,
        canTakeFromShelf: canTake,
        prompt: `${def.shortName} · ${formatRupiah(this.prices[slot.productId])} (${slot.count}/${slot.maxCount})`,
        secondaryPrompt: this.isTouchMode
          ? 'Ketuk untuk Ubah Harga · atau Ambil ke Kotak'
          : '[Klik Kiri / R] Ambil · [E] Harga · [B] Pindah Rak',
      };
    }

    return {
      type: 'shelf_slot',
      shelfIndex: slot.shelfIndex,
      slotIndex: slot.slotIndex,
      prompt:
        slot.category === 'fridge'
          ? 'Slot Kulkas Kosong (Khusus semua jenis minuman)'
          : 'Slot Rak Kosong (Ambil kotak barang untuk mengisi)',
      secondaryPrompt: !this.isTouchMode ? '[B] Pindah Posisi Rak' : undefined,
    };
  }

  private scoreTapCandidate(target: HoverTarget, ringPenalty: number): number {
    let base = 40;
    const hasUnscannedCheckout =
      Boolean(this.activeCustomer) && this.beltItems.some((b) => !b.scanned);
    const isPaying = this.activeCustomer?.phase === 'paying';

    if (target.type === 'checkout_item' && hasUnscannedCheckout) {
      base = 240;
    } else if (isPaying && this.activeCustomer) {
      const expectedType =
        this.activeCustomer.paymentMethod === 'cash'
          ? 'cash_drawer'
          : this.activeCustomer.paymentMethod === 'qris'
            ? 'qris_stand'
            : 'card_terminal';
      if (target.type === expectedType) {
        base = 240;
      } else if (
        target.type === 'cash_drawer' ||
        target.type === 'card_terminal' ||
        target.type === 'qris_stand'
      ) {
        base = 50;
      }
    } else if (this.heldBox) {
      if (target.type === 'shelf_slot') {
        const slot = this.findSlot(target.shelfIndex, target.slotIndex);
        if (
          slot &&
          canPlaceProductInShelfCategory(this.heldBox.productId, slot.category) &&
          (!slot.productId || slot.productId === this.heldBox.productId) &&
          slot.count < slot.maxCount
        ) {
          base = 210;
        } else if (target.canTakeFromShelf) {
          base = 115;
        } else {
          base = 65;
        }
      } else if (target.type === 'fridge_door') {
        base =
          !target.fridgeDoorOpen &&
          canPlaceProductInShelfCategory(this.heldBox.productId, 'fridge')
            ? 195
            : 120;
      } else if (target.type === 'crate') {
        base = 45;
      }
    } else {
      if (target.type === 'crate') {
        base = 200;
      } else if (target.type === 'fridge_door') {
        base = 170;
      } else if (target.type === 'shelf_slot') {
        base = target.canTakeFromShelf ? 165 : 85;
      } else if (target.type === 'price_tag') {
        base = 145;
      } else if (target.type === 'computer' || target.type === 'door_sign') {
        base = 155;
      }
    }

    return base - ringPenalty;
  }

  private projectWorldPointToScreen(
    worldX: number,
    worldY: number,
    worldZ: number,
    rectLeft: number,
    rectTop: number,
    rectWidth: number,
    rectHeight: number
  ): { sx: number; sy: number; dist3D: number } | null {
    const camX = this.camera.position.x;
    const camY = this.camera.position.y;
    const camZ = this.camera.position.z;
    const dx = worldX - camX;
    const dy = worldY - camY;
    const dz = worldZ - camZ;
    const dist3D = Math.hypot(dx, dy, dz);
    if (dist3D < 0.05) return null;

    this.camera.getWorldDirection(_forward);
    if ((dx * _forward.x + dy * _forward.y + dz * _forward.z) / dist3D < 0.15) {
      return null;
    }

    _projVec.set(worldX, worldY, worldZ).project(this.camera);
    if (_projVec.z < -1 || _projVec.z > 1) return null;

    return {
      sx: rectLeft + (_projVec.x * 0.5 + 0.5) * rectWidth,
      sy: rectTop + (-_projVec.y * 0.5 + 0.5) * rectHeight,
      dist3D,
    };
  }

  private findNearestCheckoutItemScreenTarget(
    clientX: number,
    clientY: number,
    rectLeft: number,
    rectTop: number,
    rectWidth: number,
    rectHeight: number,
    maxPx: number,
    maxDist: number
  ): HoverTarget | null {
    if (!this.activeCustomer) return null;
    let bestIdx = -1;
    let bestPx = maxPx;

    for (let i = 0; i < this.beltItems.length; i++) {
      const item = this.beltItems[i];
      if (item.scanned || !item.hitMesh.visible) continue;
      item.hitMesh.getWorldPosition(_worldPos);
      const projected = this.projectWorldPointToScreen(
        _worldPos.x,
        _worldPos.y,
        _worldPos.z,
        rectLeft,
        rectTop,
        rectWidth,
        rectHeight
      );
      if (!projected || projected.dist3D > maxDist) continue;
      const pxDist = Math.hypot(projected.sx - clientX, projected.sy - clientY);
      if (pxDist <= bestPx) {
        bestPx = pxDist;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) return null;
    const bItem = this.beltItems[bestIdx];
    return {
      type: 'checkout_item',
      checkoutItemIndex: bestIdx,
      prompt: this.isTouchMode
        ? `Pindai ${bItem.name} (${formatRupiah(bItem.price)})`
        : `[Klik Kiri] Pindai ${bItem.name} (${formatRupiah(bItem.price)})`,
    };
  }

  private findScreenSpaceTapFallback(
    clientX: number,
    clientY: number,
    rect: DOMRect,
    isSmallScreen: boolean,
    maxDist: number
  ): HoverTarget | null {
    const rw = Math.max(1, rect.width);
    const rh = Math.max(1, rect.height);

    // 1. Checkout scanning at the cashier belt
    if (this.activeCustomer && this.beltItems.some((b) => !b.scanned)) {
      const itemHit = this.findNearestCheckoutItemScreenTarget(
        clientX,
        clientY,
        rect.left,
        rect.top,
        rw,
        rh,
        isSmallScreen ? 68 : 50,
        maxDist
      );
      if (itemHit) return itemHit;
    }

    // 2. Payment terminal / drawer / QRIS stand when customer is paying
    if (this.activeCustomer?.phase === 'paying') {
      const method = this.activeCustomer.paymentMethod;
      const payMesh =
        method === 'cash'
          ? this.checkoutRig.cashDrawerMesh
          : method === 'qris'
            ? this.checkoutRig.qrisStandMesh
            : this.checkoutRig.cardTerminalMesh;
      payMesh.getWorldPosition(_worldPos);
      const projected = this.projectWorldPointToScreen(
        _worldPos.x,
        _worldPos.y,
        _worldPos.z,
        rect.left,
        rect.top,
        rw,
        rh
      );
      if (
        projected &&
        projected.dist3D <= maxDist &&
        Math.hypot(projected.sx - clientX, projected.sy - clientY) <= (isSmallScreen ? 64 : 46)
      ) {
        if (method === 'cash') {
          return {
            type: 'cash_drawer',
            prompt: `Buka Laci Kasir (Tunai ${formatRupiah(this.activeCustomer.cashGiven)})`,
          };
        }
        if (method === 'qris') {
          return {
            type: 'qris_stand',
            prompt: 'Scan QRIS (Bayar Instan)',
          };
        }
        return {
          type: 'card_terminal',
          prompt: 'Proses Pembayaran Kartu',
        };
      }
    }

    // 3. Floor / stack crates when hands are free
    if (!this.heldBox) {
      let bestCrate: CrateEntity | null = null;
      let bestCratePx = isSmallScreen ? 62 : 44;
      for (let i = 0; i < this.crates.length; i++) {
        const crate = this.crates[i];
        if (!crate.hitMesh.visible) continue;
        crate.hitMesh.getWorldPosition(_worldPos);
        const projected = this.projectWorldPointToScreen(
          _worldPos.x,
          _worldPos.y,
          _worldPos.z,
          rect.left,
          rect.top,
          rw,
          rh
        );
        if (!projected || projected.dist3D > maxDist) continue;
        const pxDist = Math.hypot(projected.sx - clientX, projected.sy - clientY);
        if (pxDist <= bestCratePx) {
          bestCratePx = pxDist;
          bestCrate = crate;
        }
      }
      if (bestCrate) {
        const def = PRODUCTS[bestCrate.productId];
        return {
          type: 'crate',
          crateId: bestCrate.id,
          productId: bestCrate.productId,
          prompt: `Ambil Kotak ${def.shortName} (${bestCrate.count} pcs)`,
        };
      }
    }

    // 4. Visible shelf slots (placing or taking items from shelves)
    let bestSlot: ShelfSlotRef | null = null;
    let bestSlotScore = -Infinity;
    const maxSlotPx = isSmallScreen ? 58 : 40;
    for (let i = 0; i < this.shelfSlots.length; i++) {
      const slot = this.shelfSlots[i];
      if (!slot.hitMesh.visible) continue;
      slot.hitMesh.getWorldPosition(_worldPos);
      const projected = this.projectWorldPointToScreen(
        _worldPos.x,
        _worldPos.y,
        _worldPos.z,
        rect.left,
        rect.top,
        rw,
        rh
      );
      if (!projected || projected.dist3D > maxDist) continue;
      const pxDist = Math.hypot(projected.sx - clientX, projected.sy - clientY);
      if (pxDist > maxSlotPx) continue;

      let priority = 0;
      if (this.heldBox) {
        const canFit =
          canPlaceProductInShelfCategory(this.heldBox.productId, slot.category) &&
          (!slot.productId || slot.productId === this.heldBox.productId) &&
          slot.count < slot.maxCount;
        priority = canFit ? 200 : 40;
      } else {
        priority = slot.productId && slot.count > 0 ? 150 : 20;
      }
      const score = priority - pxDist;
      if (score > bestSlotScore) {
        bestSlotScore = score;
        bestSlot = slot;
      }
    }
    if (bestSlot) {
      return this.buildShelfSlotHoverTarget(bestSlot);
    }

    return null;
  }

  private resolveTouchTapTarget(
    clientX: number,
    clientY: number,
    rect: DOMRect
  ): HoverTarget | null {
    const rw = Math.max(1, rect.width);
    const rh = Math.max(1, rect.height);
    const isSmallScreen = Math.min(rw, rh) < 640;
    const maxDist = 4.8;

    _tapNDC.x = ((clientX - rect.left) / rw) * 2 - 1;
    _tapNDC.y = -((clientY - rect.top) / rh) * 2 + 1;

    const exact = this.raycastHoverTarget(_tapNDC, maxDist, true);
    let bestTarget: HoverTarget | null = exact;
    let bestScore = exact ? this.scoreTapCandidate(exact, 0) : -Infinity;

    // Fast path: exact hit is already an optimal contextual action
    if (bestScore >= 200) {
      return bestTarget;
    }

    // Radial ring sampling around finger tap for tolerant 3D hit detection
    const r1 = isSmallScreen ? 22 : 16;
    const r2 = isSmallScreen ? 42 : 30;
    const ndcScaleX = 2 / rw;
    const ndcScaleY = 2 / rh;

    for (let i = 0; i < _TAP_RING_DIRS.length; i++) {
      const d = _TAP_RING_DIRS[i];
      _sampleNDC.set(_tapNDC.x + d[0] * r1 * ndcScaleX, _tapNDC.y + d[1] * r1 * ndcScaleY);
      const cand = this.raycastHoverTarget(_sampleNDC, maxDist, true);
      if (cand) {
        const s = this.scoreTapCandidate(cand, 8);
        if (s > bestScore) {
          bestScore = s;
          bestTarget = cand;
        }
      }
    }

    if (bestScore < 190) {
      for (let i = 0; i < _TAP_RING_OUTER_DIRS.length; i++) {
        const d = _TAP_RING_OUTER_DIRS[i];
        _sampleNDC.set(_tapNDC.x + d[0] * r2 * ndcScaleX, _tapNDC.y + d[1] * r2 * ndcScaleY);
        const cand = this.raycastHoverTarget(_sampleNDC, maxDist, true);
        if (cand) {
          const s = this.scoreTapCandidate(cand, 18);
          if (s > bestScore) {
            bestScore = s;
            bestTarget = cand;
          }
        }
      }
    }

    // Screen-space proximity snap when finger misses small checkout items, crates, or shelf edges
    if (bestScore < 180) {
      const screenSnap = this.findScreenSpaceTapFallback(
        clientX,
        clientY,
        rect,
        isSmallScreen,
        maxDist
      );
      if (screenSnap) {
        const snapScore = this.scoreTapCandidate(screenSnap, 14);
        if (snapScore > bestScore) {
          bestTarget = screenSnap;
        }
      }
    }

    return bestTarget;
  }

  private raycastHoverTarget(
    ndc: THREE.Vector2,
    maxDist = 3.8,
    preferSlotOverPriceTag = false
  ): HoverTarget | null {
    if (this.movingShelf) return null;
    this.raycaster.far = maxDist;
    this.raycaster.setFromCamera(ndc, this.camera);

    // Distance-cull interactables in O(N) arithmetic before running ray-triangle intersection
    _nearInteractables.length = 0;
    const camX = this.camera.position.x;
    const camY = this.camera.position.y;
    const camZ = this.camera.position.z;
    const maxDistSq = (maxDist + 1.5) * (maxDist + 1.5);
    for (let i = 0; i < this.interactables.length; i++) {
      const candidate = this.interactables[i];
      if (!candidate.visible) continue;
      const e = candidate.matrixWorld.elements;
      const dx = e[12] - camX;
      const dy = e[13] - camY;
      const dz = e[14] - camZ;
      if (dx * dx + dy * dy + dz * dz <= maxDistSq) {
        _nearInteractables.push(candidate);
      }
    }

    const hits = this.raycaster.intersectObjects(_nearInteractables, false);
    if (hits.length === 0) return null;

    const obj = hits[0].object;
    const data = obj.userData;

    if (data.interactType === 'crate') {
      const crate = this.crates.find((c) => c.id === data.crateId);
      if (crate) {
        const def = PRODUCTS[crate.productId];
        return {
          type: 'crate',
          crateId: crate.id,
          productId: crate.productId,
          prompt: this.isTouchMode
            ? `Ambil Kotak ${def.shortName} (${crate.count} pcs)`
            : `[Klik Kiri] Ambil Kotak ${def.shortName} (${crate.count} pcs)`,
        };
      }
    } else if (data.interactType === 'fridge_door') {
      const shelf = this.installedShelves.find((s) => s.bayIndex === data.shelfIndex);
      const isOpen = Boolean(shelf?.doorOpen);
      return {
        type: 'fridge_door',
        shelfIndex: data.shelfIndex,
        fridgeDoorOpen: isOpen,
        prompt: this.isTouchMode
          ? isOpen
            ? 'Tutup Pintu Kulkas'
            : 'Buka Pintu Kulkas (Wajib Semua Minuman)'
          : isOpen
            ? '[Klik Kiri / E] Tutup Pintu Kulkas'
            : '[Klik Kiri / E] Buka Pintu Kulkas (Wajib Minuman)',
        secondaryPrompt: !this.isTouchMode && !this.heldBox ? '[B] Pindah Posisi Kulkas' : undefined,
      };
    } else if (data.interactType === 'shelf_slot') {
      const slot = this.findSlot(data.shelfIndex, data.slotIndex);
      if (slot) {
        return this.buildShelfSlotHoverTarget(slot);
      }
    } else if (data.interactType === 'price_tag') {
      const slot = this.findSlot(data.shelfIndex, data.slotIndex);
      if (slot) {
        if (slot.category === 'fridge') {
          const shelf = this.installedShelves.find((s) => s.bayIndex === slot.shelfIndex);
          if (shelf && !shelf.doorOpen && (shelf.customerOpenTimer ?? 0) <= 0) {
            return {
              type: 'fridge_door',
              shelfIndex: slot.shelfIndex,
              fridgeDoorOpen: false,
              prompt: this.isTouchMode
                ? 'Buka Pintu Kulkas (Wajib Semua Minuman)'
                : '[Klik Kiri / E] Buka Pintu Kulkas (Wajib Minuman)',
              secondaryPrompt: !this.isTouchMode && !this.heldBox ? '[B] Pindah Posisi Kulkas' : undefined,
            };
          }
        }
        if (preferSlotOverPriceTag && this.heldBox) {
          return this.buildShelfSlotHoverTarget(slot);
        }
        if (slot.productId) {
          const def = PRODUCTS[slot.productId];
          const canTake = Boolean(
            slot.count > 0 &&
              (!this.heldBox ||
                (this.heldBox.productId === slot.productId &&
                  this.heldBox.count < this.heldBox.maxCount))
          );
          return {
            type: 'price_tag',
            shelfIndex: slot.shelfIndex,
            slotIndex: slot.slotIndex,
            productId: slot.productId,
            canTakeFromShelf: canTake,
            prompt: this.isTouchMode
              ? `Ubah Harga ${def.shortName} (${formatRupiah(this.prices[slot.productId])})`
              : `[Klik Kiri / E] Ubah Harga ${def.shortName} (${formatRupiah(this.prices[slot.productId])})`,
            secondaryPrompt: !this.isTouchMode && !this.heldBox ? '[B] Pindah Posisi Rak' : undefined,
          };
        }
        return this.buildShelfSlotHoverTarget(slot);
      }
    } else if (data.interactType === 'computer') {
      return {
        type: 'computer',
        prompt: this.isTouchMode
          ? 'Buka Komputer Grosir (Pesan Stok)'
          : '[Klik Kiri / E] Buka Komputer Grosir (Pesan Stok)',
      };
    } else if (data.interactType === 'checkout_item') {
      const idx = data.checkoutItemIndex as number;
      const bItem = this.beltItems[idx];
      if (bItem && !bItem.scanned) {
        return {
          type: 'checkout_item',
          checkoutItemIndex: idx,
          prompt: this.isTouchMode
            ? `Pindai ${bItem.name} (${formatRupiah(bItem.price)})`
            : `[Klik Kiri] Pindai ${bItem.name} (${formatRupiah(bItem.price)})`,
        };
      }
    } else if (data.interactType === 'cash_drawer') {
      if (this.activeCustomer && this.activeCustomer.phase === 'paying') {
        return {
          type: 'cash_drawer',
          prompt:
            this.activeCustomer.paymentMethod === 'cash'
              ? this.isTouchMode
                ? `Buka Laci Kasir (Tunai ${formatRupiah(this.activeCustomer.cashGiven)})`
                : `[Klik Kiri / E] Buka Laci Kasir (Tunai ${formatRupiah(this.activeCustomer.cashGiven)})`
              : this.activeCustomer.paymentMethod === 'qris'
                ? 'Pelanggan membayar QRIS (Scan Stand QRIS)'
                : 'Pelanggan membayar dengan Kartu (Gunakan Mesin EDC)',
        };
      }
      return {
        type: 'cash_drawer',
        prompt: 'Laci Kasir Tunai',
      };
    } else if (data.interactType === 'card_terminal') {
      if (this.activeCustomer && this.activeCustomer.phase === 'paying') {
        return {
          type: 'card_terminal',
          prompt:
            this.activeCustomer.paymentMethod === 'card'
              ? this.isTouchMode
                ? 'Proses Pembayaran Kartu'
                : '[Klik Kiri / E] Proses Pembayaran Kartu'
              : this.activeCustomer.paymentMethod === 'qris'
                ? 'Pelanggan membayar QRIS (Scan Stand QRIS)'
                : 'Pelanggan membayar Tunai (Klik Laci Kasir)',
        };
      }
      return {
        type: 'card_terminal',
        prompt: 'Mesin EDC Kartu',
      };
    } else if (data.interactType === 'qris_stand') {
      if (this.activeCustomer && this.activeCustomer.phase === 'paying') {
        return {
          type: 'qris_stand',
          prompt:
            this.activeCustomer.paymentMethod === 'qris'
              ? this.isTouchMode
                ? 'Scan QRIS (Bayar Instan)'
                : '[Klik Kiri / E] Scan QRIS (Bayar Instan)'
              : this.activeCustomer.paymentMethod === 'cash'
                ? 'Pelanggan membayar Tunai (Klik Laci Kasir)'
                : 'Pelanggan membayar Kartu (Klik Mesin EDC)',
        };
      }
      return {
        type: 'qris_stand',
        prompt: 'Stand QRIS',
      };
    } else if (data.interactType === 'door_sign') {
      if (this.minuteOfDay >= this.closeMinute) {
        return {
          type: 'door_sign',
          prompt: 'Toko Sudah Tutup (20:00) · Layani pelanggan tersisa',
        };
      }
      if (this.isStoreClosing) {
        return {
          type: 'door_sign',
          prompt: this.isTouchMode
            ? 'Balik Papan ke BUKA'
            : '[Klik Kiri / E] Balik Papan ke BUKA',
          secondaryPrompt:
            this.customers.length === 0 && !this.activeCustomer
              ? this.isTouchMode
                ? 'Ketuk Tutup Buku di kanan atas'
                : '[T] Tutup Buku Sekarang'
              : `Menunggu ${this.customers.length} pelanggan keluar`,
        };
      }
      return {
        type: 'door_sign',
        prompt: this.isTouchMode
          ? 'Balik Papan ke TUTUP (Berhenti Terima Pelanggan)'
          : '[Klik Kiri / E] Balik Papan ke TUTUP (Berhenti Terima Pelanggan)',
      };
    }

    return null;
  }

  private updateDayLighting() {
    if (!this.scene || !this.hemiLight || !this.keyLight) return;

    const m = THREE.MathUtils.clamp(this.minuteOfDay, 480, this.closeMinute);
    const isMobilePerf = this.isTouchMode;

    const frames = LIGHT_KEYFRAMES;

    let a = frames[0];
    let b = frames[frames.length - 1];
    let t = 0;

    for (let i = 0; i < frames.length - 1; i++) {
      if (m >= frames[i].minute && m <= frames[i + 1].minute) {
        a = frames[i];
        b = frames[i + 1];
        const span = Math.max(1, b.minute - a.minute);
        t = (m - a.minute) / span;
        break;
      }
    }

    // Smoothstep easing for gentle color transitions
    const s = t * t * (3 - 2 * t);
    const isRainy = this.dailyEvent === 'rainy_day';
    const isHot = this.dailyEvent === 'hot_weather';
    const isCloudy = this.dailyEvent === 'wholesale_promo';

    this._tempColorA.setHex(a.sky);
    this._tempColorB.setHex(b.sky);
    this._skyColor.copy(this._tempColorA).lerp(this._tempColorB, s);
    if (isRainy) {
      this._tempColorA.setHex(0x64748b);
      this._skyColor.lerp(this._tempColorA, 0.58);
    } else if (isCloudy) {
      this._tempColorA.setHex(0xcbd5e1);
      this._skyColor.lerp(this._tempColorA, 0.25);
    } else if (isHot && m < 1020) {
      this._tempColorA.setHex(0xfef3c7);
      this._skyColor.lerp(this._tempColorA, 0.22);
    }
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(this._skyColor);
    }

    this._tempColorA.setHex(a.fog);
    this._tempColorB.setHex(b.fog);
    this._fogColor.copy(this._tempColorA).lerp(this._tempColorB, s);
    if (isRainy) {
      this._tempColorA.setHex(0x7c8ea4);
      this._fogColor.lerp(this._tempColorA, 0.55);
    } else if (isCloudy) {
      this._tempColorA.setHex(0xd6dee8);
      this._fogColor.lerp(this._tempColorA, 0.22);
    } else if (isHot && m < 1020) {
      this._tempColorA.setHex(0xfef9c3);
      this._fogColor.lerp(this._tempColorA, 0.18);
    }
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.copy(this._fogColor);
    }

    const hasEnv = Boolean(this.scene.environment);
    const hasPointLights = Boolean(this.fillLight?.visible || this.checkoutLight?.visible);
    const sunBoost = !hasEnv ? 1.18 : isMobilePerf ? 1.05 : 1.0;
    const weatherSunMult = isRainy ? 0.52 : isCloudy ? 0.84 : isHot ? 1.08 : 1.0;

    this._tempColorA.setHex(a.sunColor);
    this._tempColorB.setHex(b.sunColor);
    this.keyLight.color.copy(this._tempColorA).lerp(this._tempColorB, s);
    if (isRainy) {
      this._tempColorA.setHex(0xcbd5e1);
      this.keyLight.color.lerp(this._tempColorA, 0.45);
    } else if (isHot && m < 1020) {
      this._tempColorA.setHex(0xfef08a);
      this.keyLight.color.lerp(this._tempColorA, 0.18);
    }
    this.keyLight.intensity =
      THREE.MathUtils.lerp(a.sunIntensity, b.sunIntensity, s) * sunBoost * weatherSunMult;
    this.keyLight.position.set(
      THREE.MathUtils.lerp(a.sunPos[0], b.sunPos[0], s),
      THREE.MathUtils.lerp(a.sunPos[1], b.sunPos[1], s),
      THREE.MathUtils.lerp(a.sunPos[2], b.sunPos[2], s)
    );

    this._tempColorA.setHex(a.hemiSky);
    this._tempColorB.setHex(b.hemiSky);
    this.hemiLight.color.copy(this._tempColorA).lerp(this._tempColorB, s);
    if (isRainy) {
      this._tempColorA.setHex(0x94a3b8);
      this.hemiLight.color.lerp(this._tempColorA, 0.4);
    }

    this._tempColorA.setHex(a.hemiGround);
    this._tempColorB.setHex(b.hemiGround);
    this.hemiLight.groundColor.copy(this._tempColorA).lerp(this._tempColorB, s);

    const hA = isMobilePerf ? a.mobileHemiIntensity : a.hemiIntensity;
    const hB = isMobilePerf ? b.mobileHemiIntensity : b.hemiIntensity;
    const envComp = !hasEnv ? (!hasPointLights && m >= 1030 ? 0.48 : 0.36) : 0;
    this.hemiLight.intensity =
      THREE.MathUtils.lerp(hA, hB, s) * (isRainy ? 0.92 : 1.0) + envComp;

    const pointVal =
      THREE.MathUtils.lerp(a.pointIntensity, b.pointIntensity, s) * (isRainy ? 1.28 : 1.0);
    if (this.fillLight) this.fillLight.intensity = pointVal;
    if (this.checkoutLight) this.checkoutLight.intensity = pointVal;

    if (this.ceilingLedMat) {
      this.ceilingLedMat.emissiveIntensity =
        THREE.MathUtils.lerp(a.ledIntensity, b.ledIntensity, s) * (isRainy ? 1.25 : 1.0);
    }

    this.scene.environmentIntensity =
      THREE.MathUtils.lerp(
        isMobilePerf ? Math.max(0.56, a.envIntensity) : a.envIntensity,
        isMobilePerf ? Math.max(0.56, b.envIntensity) : b.envIntensity,
        s
      ) * (isRainy ? 0.85 : 1.0);
    this.renderer.toneMappingExposure =
      THREE.MathUtils.lerp(a.exposure, b.exposure, s) *
      (this.isSoftwareGl ? 0.96 : 1.0);
  }

  private updateDayTime(delta: number) {
    if (!this.hasStarted || this.activeModal === 'summary') return;

    // 1 real second = 1 in-game minute (or 3x faster with timeScale = 3)
    if (!this.isStoreClosing) {
      const prevMinute = Math.floor(this.minuteOfDay);
      this.minuteOfDay += delta * 1.0 * this.timeScale;
      let minuteChanged = Math.floor(this.minuteOfDay) !== prevMinute;
      if (this.minuteOfDay >= this.closeMinute) {
        this.minuteOfDay = this.closeMinute;
        this.isStoreClosing = true;
        this.refreshDoorSign();
        this.saveProgress();
        this.showToast('Jam tutup (20:00)! Layani pelanggan tersisa untuk tutup buku.');
        minuteChanged = true;
      }
      if (minuteChanged) {
        this.updateDayLighting();
        if (this.clockHourHand && this.clockMinuteHand) {
          const hours = (this.minuteOfDay / 60) % 12;
          const mins = this.minuteOfDay % 60;
          this.clockHourHand.rotation.z = -(hours / 12) * Math.PI * 2;
          this.clockMinuteHand.rotation.z = -(mins / 60) * Math.PI * 2;
        }
        this.hudDirty = true;
      }
    }

    // Auto-close day when natural closing hour arrives and store is empty
    if (
      this.isStoreClosing &&
      this.minuteOfDay >= this.closeMinute &&
      this.customers.length === 0 &&
      !this.activeCustomer
    ) {
      if (this.coopClient.isActiveCoop()) {
        if (this.coopClient.getRole() === 'host') {
          this.coopClient.sendAction({ kind: 'close_day' });
        }
      } else {
        this.triggerEndOfDaySummary();
      }
    }
  }

  private triggerEndOfDaySummary() {
    if (this.activeModal === 'summary') return;
    this.clearInputs();
    this.activeModal = 'summary';

    if (!this.dayOperatingCostCharged) {
      const extraRent = STORE_EXPANSIONS[this.expansionLevel].extraDailyRent;
      const operatingCost = 55000 + this.installedShelves.length * 12000 + extraRent;
      const staffWages = this.hiredStaff.reduce(
        (sum, s) => (s.active ? sum + (WAREHOUSE_STAFF_BY_ID[s.id]?.dailyWage ?? 0) : sum),
        0
      );
      this.dayOperatingCost = operatingCost;
      this.dayStaffWages = staffWages;
      this.dayOperatingCostCharged = true;
      this.balance = Math.max(0, this.balance - operatingCost - staffWages);
    }

    const netProfit = this.dayRevenue - this.dayExpenses - this.dayOperatingCost - this.dayStaffWages;
    const storeLevel = getStoreLevelProgress(this.storeXp).level;
    const record: DailySalesRecord = {
      day: this.day,
      dailyEvent: this.dailyEvent,
      revenue: this.dayRevenue,
      expenses: this.dayExpenses,
      operatingCost: this.dayOperatingCost,
      staffWages: this.dayStaffWages,
      netProfit,
      customersServed: this.dayCustomersServed,
      itemsSold: this.dayItemsSold,
      productSales: { ...this.dayProductSales },
    };

    const existingIdx = this.salesHistory.findIndex((r) => r.day === this.day);
    if (existingIdx >= 0) {
      this.salesHistory[existingIdx] = record;
    } else {
      this.salesHistory.push(record);
      this.salesHistory.sort((a, b) => a.day - b.day);
      if (this.salesHistory.length > 14) {
        this.salesHistory = this.salesHistory.slice(-14);
      }
    }
    this.salesHistoryDirty = true;
    this.saveProgress();

    this.daySummary = {
      day: this.day,
      dailyEvent: this.dailyEvent,
      revenue: this.dayRevenue,
      expenses: this.dayExpenses,
      operatingCost: this.dayOperatingCost,
      staffWages: this.dayStaffWages,
      netProfit,
      customersServed: this.dayCustomersServed,
      itemsSold: this.dayItemsSold,
      endingBalance: this.balance,
      storeRating: this.getEffectiveRating(),
      storeLevel,
      productSales: { ...this.dayProductSales },
    };
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.hudDirty = true;
    this.emitHudState();
  }

  private showCustomerReaction(
    cust: CustomerEntity,
    text: string,
    tone: ReactionTone,
    ratingDelta: number
  ) {
    cust.lastReactionText = text;
    cust.lastReactionTone = tone;
    drawReactionBubbleCanvas(cust.parts.reactionCanvas, text, tone);
    cust.parts.reactionTexture.needsUpdate = true;
    cust.parts.reactionSprite.visible = true;
    cust.parts.reactionSprite.position.y = 2.0;
    (cust.parts.reactionSprite.material as THREE.SpriteMaterial).opacity = 1;
    cust.reactionTimer = 2.5;

    if (ratingDelta !== 0) {
      this.storeRating = THREE.MathUtils.clamp(
        Math.round((this.storeRating + ratingDelta) * 100) / 100,
        1.0,
        5.0
      );
      this.hudDirty = true;
    }
  }

  private getSlotDemandWeight(slot: ShelfSlotRef): number {
    const cat = slot.productId ? PRODUCTS[slot.productId].category : slot.category;
    switch (this.dailyEvent) {
      case 'hot_weather':
        return cat === 'fridge' ? 3.2 : cat === 'fruit' ? 1.8 : 0.85;
      case 'rainy_day':
        return cat === 'general' ? 2.6 : cat === 'fridge' ? 0.45 : 0.9;
      case 'fruit_festival':
        return cat === 'fruit' ? 3.4 : 0.9;
      default:
        return 1.0;
    }
  }

  private pickWeightedSlot(
    slots: ShelfSlotRef[],
    exclude?: Set<ShelfSlotRef>,
    requireStocked = false
  ): ShelfSlotRef | null {
    let totalWeight = 0;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (exclude && exclude.has(s)) continue;
      if (requireStocked && (s.count <= 0 || s.productId === null)) continue;
      totalWeight += this.getSlotDemandWeight(s);
    }
    if (totalWeight <= 0) return null;
    let roll = Math.random() * totalWeight;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (exclude && exclude.has(s)) continue;
      if (requireStocked && (s.count <= 0 || s.productId === null)) continue;
      roll -= this.getSlotDemandWeight(s);
      if (roll <= 0) return s;
    }
    return slots[slots.length - 1] ?? null;
  }

  private updateCustomerSpawning(delta: number) {
    if (!this.hasStarted || this.isStoreClosing || this.activeModal === 'summary') return;

    let activeNonLeaving = 0;
    for (let i = 0; i < this.customers.length; i++) {
      if (this.customers[i].phase !== 'leaving') {
        activeNonLeaving++;
      }
    }

    // Rating, store size, and daily event drive maximum concurrent shoppers & spawn rate
    const effectiveRating = this.getEffectiveRating();
    const customerBonus = STORE_EXPANSIONS[this.expansionLevel].customerBonus;
    const eventCapBonus =
      this.dailyEvent === 'weekend_rush' ? 2 : this.dailyEvent === 'hot_weather' ? 1 : 0;
    const maxCustomers =
      (effectiveRating >= 4.3 ? 5 : effectiveRating >= 3.2 ? 4 : 3) +
      customerBonus +
      eventCapBonus;

    if (activeNonLeaving >= maxCustomers) return;

    this.customerSpawnTimer -= delta;
    if (this.customerSpawnTimer > 0) return;

    const stockedSlots: ShelfSlotRef[] = [];
    for (let i = 0; i < this.shelfSlots.length; i++) {
      const s = this.shelfSlots[i];
      if (s.count > 0 && s.productId !== null) {
        stockedSlots.push(s);
      }
    }

    if (stockedSlots.length === 0) {
      // On Day 1 before any opening stock has been placed, give player time to buy & arrange shelves first
      if (this.day === 1 && this.dayItemsSold === 0 && this.dayCustomersServed === 0) {
        this.customerSpawnTimer = 3;
        return;
      }
      // Allow an occasional shopper to walk in and react "Barang habis!" if empty
      if (activeNonLeaving >= 1) {
        this.customerSpawnTimer = 4;
        return;
      }
      this.spawnCustomer(this.shelfSlots);
      this.customerSpawnTimer = 14;
      return;
    }

    this.spawnCustomer(stockedSlots);
    // Higher rating, competitive prices, and busy daily events bring customers faster
    const ratingFactor = (5.0 - effectiveRating) * 2.1; // 0s at 5.0*, +8.4s at 1.0*
    const eventSpawnMult =
      this.dailyEvent === 'weekend_rush'
        ? 0.72
        : this.dailyEvent === 'hot_weather'
          ? 0.84
          : this.dailyEvent === 'payday_boom'
            ? 0.88
            : this.dailyEvent === 'rainy_day'
              ? 1.12
              : 1.0;
    this.customerSpawnTimer = Math.max(
      3.8,
      (5.5 + ratingFactor + Math.random() * 3.0) * eventSpawnMult
    );
  }

  private getQueuePosition(index: number): THREE.Vector3 {
    if (index < 5) {
      return new THREE.Vector3(2.9, 0, 1.55 - index * 1.05);
    }
    const overflow = index - 5;
    return new THREE.Vector3(1.85, 0, -2.65 + (overflow % 5) * 1.05);
  }

  private getSlotCustomerStandPos(slot: ShelfSlotRef): THREE.Vector3 {
    const layout = this.getShelfLayout(slot.shelfIndex);
    const rotY = layout.rotY;
    slot.hitMesh.getWorldPosition(_worldPos);
    return new THREE.Vector3(
      _worldPos.x + Math.sin(rotY) * 0.92,
      0,
      _worldPos.z + Math.cos(rotY) * 0.92
    );
  }

  private hasGridLineOfSight(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    blockedGrid: Uint8Array,
    cols: number,
    rows: number,
    minX: number,
    minZ: number,
    cellSize: number
  ): boolean {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const dist = Math.hypot(dx, dz);
    const steps = Math.max(2, Math.ceil(dist / (cellSize * 0.45)));
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const wx = x0 + dx * t;
      const wz = z0 + dz * t;
      const c = Math.max(0, Math.min(cols - 1, Math.floor((wx - minX) / cellSize)));
      const r = Math.max(0, Math.min(rows - 1, Math.floor((wz - minZ) / cellSize)));
      if (blockedGrid[r * cols + c] === 1) return false;
    }
    return true;
  }

  private findGridPath(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    const cellSize = 0.45;
    const minX = -7.65;
    const maxX = 7.65;
    const minZ = this.getStoreZMin() - 0.1;
    const maxZ = 6.75;
    const cols = Math.ceil((maxX - minX) / cellSize);
    const rows = Math.ceil((maxZ - minZ) / cellSize);
    const total = cols * rows;
    const blocked = new Uint8Array(total);
    const margin = 0.25;

    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      const c0 = Math.max(0, Math.floor((c.minX - margin - minX) / cellSize));
      const c1 = Math.min(cols - 1, Math.floor((c.maxX + margin - minX) / cellSize));
      const r0 = Math.max(0, Math.floor((c.minZ - margin - minZ) / cellSize));
      const r1 = Math.min(rows - 1, Math.floor((c.maxZ + margin - minZ) / cellSize));
      for (let r = r0; r <= r1; r++) {
        for (let col = c0; col <= c1; col++) {
          blocked[r * cols + col] = 1;
        }
      }
    }

    const toCell = (wx: number, wz: number): [number, number] => [
      Math.max(0, Math.min(cols - 1, Math.floor((wx - minX) / cellSize))),
      Math.max(0, Math.min(rows - 1, Math.floor((wz - minZ) / cellSize))),
    ];
    const [sc0, sr0] = toCell(from.x, from.z);
    const [gc0, gr0] = toCell(to.x, to.z);
    const startIdx = sr0 * cols + sc0;
    const goalIdx = gr0 * cols + gc0;
    blocked[startIdx] = 0;
    blocked[goalIdx] = 0;

    if (
      startIdx === goalIdx ||
      this.hasGridLineOfSight(from.x, from.z, to.x, to.z, blocked, cols, rows, minX, minZ, cellSize)
    ) {
      return [to.clone()];
    }

    const gScore = new Float32Array(total);
    gScore.fill(1e9);
    const parent = new Int32Array(total);
    parent.fill(-1);
    const closed = new Uint8Array(total);
    const open: number[] = [startIdx];
    const fScore = new Float32Array(total);
    fScore.fill(1e9);
    gScore[startIdx] = 0;
    fScore[startIdx] = Math.hypot(gc0 - sc0, gr0 - sr0);

    const dirs = [
      [1, 0, 1],
      [-1, 0, 1],
      [0, 1, 1],
      [0, -1, 1],
      [1, 1, 1.414],
      [1, -1, 1.414],
      [-1, 1, 1.414],
      [-1, -1, 1.414],
    ];

    let found = false;
    let iterations = 0;
    while (open.length > 0 && iterations < 2400) {
      iterations++;
      let bestPos = 0;
      let bestF = fScore[open[0]];
      for (let i = 1; i < open.length; i++) {
        const f = fScore[open[i]];
        if (f < bestF) {
          bestF = f;
          bestPos = i;
        }
      }
      const cur = open[bestPos];
      open[bestPos] = open[open.length - 1];
      open.pop();

      if (cur === goalIdx) {
        found = true;
        break;
      }
      if (closed[cur] === 1) continue;
      closed[cur] = 1;

      const cc = cur % cols;
      const cr = Math.floor(cur / cols);

      for (let d = 0; d < dirs.length; d++) {
        const dc = dirs[d][0];
        const dr = dirs[d][1];
        const cost = dirs[d][2];
        const nc = cc + dc;
        const nr = cr + dr;
        if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
        const nIdx = nr * cols + nc;
        if (closed[nIdx] === 1 || blocked[nIdx] === 1) continue;
        if (dc !== 0 && dr !== 0) {
          if (blocked[cr * cols + nc] === 1 || blocked[nr * cols + cc] === 1) continue;
        }
        const tentativeG = gScore[cur] + cost;
        if (tentativeG < gScore[nIdx]) {
          parent[nIdx] = cur;
          gScore[nIdx] = tentativeG;
          fScore[nIdx] = tentativeG + Math.hypot(gc0 - nc, gr0 - nr);
          open.push(nIdx);
        }
      }
    }

    if (!found) {
      return [to.clone()];
    }

    const rawPts: THREE.Vector3[] = [];
    let trace = goalIdx;
    while (trace !== -1 && trace !== startIdx) {
      if (trace === goalIdx) {
        rawPts.push(to.clone());
      } else {
        const tc = trace % cols;
        const tr = Math.floor(trace / cols);
        rawPts.push(new THREE.Vector3(minX + (tc + 0.5) * cellSize, 0, minZ + (tr + 0.5) * cellSize));
      }
      trace = parent[trace];
    }
    rawPts.reverse();
    if (rawPts.length <= 1) return rawPts.length === 1 ? rawPts : [to.clone()];

    // String-pull / smooth unnecessary zigzags
    const smoothed: THREE.Vector3[] = [];
    let anchorX = from.x;
    let anchorZ = from.z;
    let idx = 0;
    while (idx < rawPts.length) {
      let furthest = idx;
      for (let probe = rawPts.length - 1; probe > idx; probe--) {
        if (
          this.hasGridLineOfSight(
            anchorX,
            anchorZ,
            rawPts[probe].x,
            rawPts[probe].z,
            blocked,
            cols,
            rows,
            minX,
            minZ,
            cellSize
          )
        ) {
          furthest = probe;
          break;
        }
      }
      const nextPt = rawPts[furthest];
      smoothed.push(nextPt);
      anchorX = nextPt.x;
      anchorZ = nextPt.z;
      idx = furthest + 1;
    }

    return smoothed;
  }

  private buildAislePath(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    return this.findGridPath(from, to);
  }

  private buildQueuePath(from: THREE.Vector3, qPos: THREE.Vector3): THREE.Vector3[] {
    const entry = new THREE.Vector3(1.45, 0, qPos.z);
    const path = this.findGridPath(from, entry);
    path.push(qPos.clone());
    return path;
  }

  private buildExitPath(from: THREE.Vector3): THREE.Vector3[] {
    const path = this.findGridPath(from, this.doorInsidePos);
    path.push(this.doorOutsidePos.clone());
    return path;
  }

  private acquireCustomerParts(shirtColor: number, hairColor: number): CustomerMeshParts {
    const pooled = this.customerPartsPool.pop();
    if (pooled) {
      this.modelFactory.applyCustomerAppearance(pooled, shirtColor, hairColor);
      return pooled;
    }
    return this.modelFactory.createCustomerModel(shirtColor, hairColor);
  }

  private releaseCustomerParts(parts: CustomerMeshParts) {
    this.scene.remove(parts.group);
    while (parts.basketItemsGroup.children.length > 0) {
      const child = parts.basketItemsGroup.children[0];
      parts.basketItemsGroup.remove(child);
      this.disposeEphemeralObject(child);
    }
    parts.leftArm.rotation.x = 0;
    parts.rightArm.rotation.x = 0;
    parts.leftLeg.rotation.x = 0;
    parts.rightLeg.rotation.x = 0;
    parts.statusMesh.rotation.y = 0;
    parts.statusMesh.visible = false;
    parts.patienceGroup.visible = false;
    parts.reactionSprite.visible = false;
    if (this.customerPartsPool.length < 10) {
      this.customerPartsPool.push(parts);
    } else {
      parts.reactionTexture.dispose();
      this.disposeEphemeralObject(parts.group);
    }
  }

  private spawnCustomer(candidateSlots: ShelfSlotRef[]) {
    const shirt = SHIRT_COLORS[Math.floor(Math.random() * SHIRT_COLORS.length)];
    const hair = HAIR_COLORS[Math.floor(Math.random() * HAIR_COLORS.length)];
    const parts = this.acquireCustomerParts(shirt, hair);
    parts.group.position.copy(this.doorOutsidePos);
    this.scene.add(parts.group);

    const targetSlot =
      this.pickWeightedSlot(candidateSlots) ??
      candidateSlots[Math.floor(Math.random() * candidateSlots.length)];
    const shelfSpot = this.getSlotCustomerStandPos(targetSlot);

    const name = CUSTOMER_NAMES[Math.floor(Math.random() * CUSTOMER_NAMES.length)];
    const desiredCount =
      this.dailyEvent === 'payday_boom' || this.dailyEvent === 'rainy_day'
        ? 2 + Math.floor(Math.random() * 3) // 2-4 items
        : this.dailyEvent === 'weekend_rush'
          ? 1 + Math.floor(Math.random() * 4) // 1-4 items
          : 1 + Math.floor(Math.random() * 3); // 1-3 items
    const maxPatience = this.dailyEvent === 'payday_boom' ? 35 : 30;

    const waypoints: THREE.Vector3[] = [
      this.doorInsidePos.clone(),
      ...this.buildAislePath(this.doorInsidePos, shelfSpot),
    ];

    const cust: CustomerEntity = {
      id: `cust_${this.nextCustomerId++}`,
      name,
      shirtColor: shirt,
      hairColor: hair,
      parts,
      phase: 'browsing',
      waypoints,
      targetShelfSlot: targetSlot,
      visitedSlots: new Set([targetSlot]),
      sawOverpriced: false,
      sawAboveRecommended: false,
      bestPriceTone: null,
      desiredCount,
      basket: [],
      waitTimer: 0,
      walkCycle: 0,
      paymentMethod: (() => {
        const r = Math.random();
        return r < 0.45 ? 'cash' : r < 0.72 ? 'card' : 'qris';
      })(),
      cashGiven: 0,
      queueIndex: -1,
      reactionTimer: 0,
      maxPatience,
      patienceRemaining: maxPatience,
      patienceWarned: false,
    };

    this.customers.push(cust);
    soundFX.playDoorChime();
  }

  private handleCustomerLostPatience(cust: CustomerEntity) {
    this.showCustomerReaction(cust, 'Kelamaan! Batal!', 'bad', -0.22);
    soundFX.playError();
    this.showToast(`${cust.name} kesal menunggu terlalu lama dan pergi!`);

    cust.parts.statusMesh.visible = false;
    cust.parts.patienceGroup.visible = false;
    cust.basket = [];
    while (cust.parts.basketItemsGroup.children.length > 0) {
      const child = cust.parts.basketItemsGroup.children[0];
      cust.parts.basketItemsGroup.remove(child);
      this.disposeEphemeralObject(child);
    }

    if (cust === this.activeCustomer) {
      this.beltItems.forEach((item) => {
        this.checkoutRig.group.remove(item.mesh);
        this.disposeEphemeralObject(item.mesh);
        const idx = this.interactables.indexOf(item.hitMesh);
        if (idx !== -1) this.interactables.splice(idx, 1);
      });
      this.beltItems = [];
      if (this.activeModal === 'cash_register' || this.activeModal === 'card_terminal') {
        this.activeModal = 'none';
      }
      this.activeCustomer = null;
      this.refreshPosScreen();
    }

    cust.phase = 'leaving';
    cust.queueIndex = -1;
    cust.waypoints = this.buildExitPath(cust.parts.group.position);
    this.advanceCustomerQueue();
    this.saveProgress();
    this.hudDirty = true;
  }

  private updateCustomerPatienceVisual(cust: CustomerEntity) {
    const ratio = THREE.MathUtils.clamp(cust.patienceRemaining / cust.maxPatience, 0, 1);
    cust.parts.patienceGroup.visible = true;
    cust.parts.patienceGroup.quaternion.copy(this.camera.quaternion);
    cust.parts.patienceFillMesh.scale.x = Math.max(0.001, ratio);
    cust.parts.patienceFillMesh.position.x = -(1 - ratio) * 0.27;
    const targetHex = ratio > 0.5 ? 0x22c55e : ratio > 0.25 ? 0xf59e0b : 0xef4444;
    if (cust.parts.patienceFillMat.color.getHex() !== targetHex) {
      cust.parts.patienceFillMat.color.setHex(targetHex);
    }
  }

  private updateCustomers(delta: number) {
    for (let i = this.customers.length - 1; i >= 0; i--) {
      const cust = this.customers[i];

      // Animate floating reaction speech bubble above head
      if (cust.reactionTimer > 0) {
        cust.reactionTimer -= delta;
        cust.parts.reactionSprite.position.y += delta * 0.1;
        if (cust.reactionTimer < 0.6) {
          (cust.parts.reactionSprite.material as THREE.SpriteMaterial).opacity = Math.max(
            0,
            cust.reactionTimer / 0.6
          );
        }
        if (cust.reactionTimer <= 0) {
          cust.parts.reactionSprite.visible = false;
        }
      }

      // Only the front-most customer currently at the cash register counts down & displays patience.
      // Customers queued behind wait calmly without a patience bar until they reach the front.
      const isFrontCustomerAtRegister =
        (cust === this.activeCustomer &&
          (cust.phase === 'at_register' || cust.phase === 'paying')) ||
        (this.activeCustomer === null &&
          cust.phase === 'queuing' &&
          cust.queueIndex === 0 &&
          cust.waypoints.length === 0);

      if (isFrontCustomerAtRegister) {
        const isPausedForPaymentModal =
          cust === this.activeCustomer &&
          (this.activeModal === 'cash_register' || this.activeModal === 'card_terminal');
        if (!isPausedForPaymentModal) {
          cust.patienceRemaining -= delta;
        }
        this.updateCustomerPatienceVisual(cust);

        if (
          cust.patienceRemaining <= Math.min(4.5, cust.maxPatience * 0.35) &&
          !cust.patienceWarned &&
          cust.patienceRemaining > 0
        ) {
          cust.patienceWarned = true;
          this.showCustomerReaction(cust, 'Lama banget...', 'warn', 0);
        }

        if (cust.patienceRemaining <= 0) {
          this.handleCustomerLostPatience(cust);
          continue;
        }
      } else {
        cust.parts.patienceGroup.visible = false;
      }

      if (cust.waypoints.length > 0) {
        const target = cust.waypoints[0];
        _toTarget.subVectors(target, cust.parts.group.position);
        _toTarget.y = 0;
        const dist = _toTarget.length();

        if (dist < 0.12) {
          cust.parts.group.position.x = target.x;
          cust.parts.group.position.z = target.z;
          cust.waypoints.shift();
          this.onCustomerWaypointReached(cust);
        } else {
          _toTarget.normalize();

          // Prevent queuing customers from walking through the customer ahead of them
          let blockedAhead = false;
          if (cust.phase === 'queuing') {
            for (let j = 0; j < this.customers.length; j++) {
              const other = this.customers[j];
              if (other === cust || other.phase === 'leaving' || other.phase === 'browsing' || other.phase === 'picking') {
                continue;
              }
              _toOther.subVectors(other.parts.group.position, cust.parts.group.position);
              _toOther.y = 0;
              const dOther = _toOther.length();
              if (dOther > 0.01 && dOther < 0.78 && _toOther.dot(_toTarget) / dOther > 0.45) {
                blockedAhead = true;
                break;
              }
            }
          }

          if (blockedAhead) {
            cust.parts.leftLeg.rotation.x = THREE.MathUtils.damp(cust.parts.leftLeg.rotation.x, 0, 10, delta);
            cust.parts.rightLeg.rotation.x = THREE.MathUtils.damp(cust.parts.rightLeg.rotation.x, 0, 10, delta);
            cust.parts.leftArm.rotation.x = THREE.MathUtils.damp(cust.parts.leftArm.rotation.x, 0, 10, delta);
            cust.parts.rightArm.rotation.x = THREE.MathUtils.damp(cust.parts.rightArm.rotation.x, 0, 10, delta);
          } else {
            const speed = 1.85;
            cust.parts.group.position.addScaledVector(_toTarget, Math.min(dist, speed * delta));

            // Smooth shortest-angle facing direction
            const targetAngle = Math.atan2(_toTarget.x, _toTarget.z);
            const angleDiff = Math.atan2(
              Math.sin(targetAngle - cust.parts.group.rotation.y),
              Math.cos(targetAngle - cust.parts.group.rotation.y)
            );
            cust.parts.group.rotation.y += angleDiff * (1 - Math.exp(-12 * delta));

            // Articulated walk cycle
            cust.walkCycle += delta * 9;
            const swing = Math.sin(cust.walkCycle) * 0.55;
            cust.parts.leftLeg.rotation.x = swing;
            cust.parts.rightLeg.rotation.x = -swing;
            cust.parts.leftArm.rotation.x = -swing * 0.5;
            cust.parts.rightArm.rotation.x = swing * 0.35;
          }
        }
      } else {
        // Idle pose
        cust.parts.leftLeg.rotation.x = THREE.MathUtils.damp(cust.parts.leftLeg.rotation.x, 0, 10, delta);
        cust.parts.rightLeg.rotation.x = THREE.MathUtils.damp(cust.parts.rightLeg.rotation.x, 0, 10, delta);
        cust.parts.leftArm.rotation.x = THREE.MathUtils.damp(cust.parts.leftArm.rotation.x, 0, 10, delta);
        cust.parts.rightArm.rotation.x = THREE.MathUtils.damp(cust.parts.rightArm.rotation.x, 0, 10, delta);

        if (cust.phase === 'picking') {
          cust.waitTimer -= delta;
          if (cust.waitTimer <= 0) {
            this.performCustomerPick(cust);
          }
        } else if (cust.phase === 'leaving') {
          this.releaseCustomerParts(cust.parts);
          this.customers.splice(i, 1);
          this.hudDirty = true;
        } else if (cust.phase === 'at_register' || cust.phase === 'paying') {
          // Face the checkout counter (+Z)
          cust.parts.group.rotation.y = 0;
          cust.parts.statusMesh.rotation.y += delta * 2.5;
        } else if (cust.phase === 'queuing') {
          // Face forward toward the checkout line
          cust.parts.group.rotation.y = 0;
        }
      }
    }
  }

  private onCustomerWaypointReached(cust: CustomerEntity) {
    if (cust.waypoints.length > 0) return;

    if (cust.phase === 'browsing') {
      // Face the target shelf cleanly regardless of shelf rotation
      const bayRotY = cust.targetShelfSlot
        ? this.getShelfLayout(cust.targetShelfSlot.shelfIndex).rotY
        : 0;
      cust.parts.group.rotation.y = bayRotY + Math.PI;
      cust.phase = 'picking';
      cust.waitTimer = cust.basket.length === 0 ? 1.05 : 0.75;
      if (cust.targetShelfSlot?.category === 'fridge') {
        const fridge = this.installedShelves.find(
          (s) => s.bayIndex === cust.targetShelfSlot?.shelfIndex
        );
        if (fridge) {
          fridge.customerOpenTimer = Math.max(fridge.customerOpenTimer ?? 0, cust.waitTimer + 0.55);
        }
      }
    } else if (cust.phase === 'queuing') {
      if (cust.queueIndex === 0 && !this.activeCustomer) {
        this.beginCheckoutForCustomer(cust);
      }
    }
  }

  private performCustomerPick(cust: CustomerEntity) {
    const slot = cust.targetShelfSlot;
    if (slot?.category === 'fridge') {
      const fridge = this.installedShelves.find((s) => s.bayIndex === slot.shelfIndex);
      if (fridge) {
        fridge.customerOpenTimer = Math.max(fridge.customerOpenTimer ?? 0, 0.75);
      }
    }

    if (slot && slot.productId && slot.count > 0) {
      const pid = slot.productId;
      const price = this.prices[pid];
      const recommended = this.marketPrices[pid] ?? PRODUCTS[pid].basePrice;
      const ratio = price / recommended;

      if (price > recommended && ratio > 1.35) {
        cust.sawOverpriced = true;
        cust.sawAboveRecommended = true;
        this.showCustomerReaction(cust, 'Terlalu mahal!', 'bad', 0);
      } else {
        const isAboveRecommended = price > recommended;
        const limitForSlot = isAboveRecommended ? 1 : cust.desiredCount;

        if (isAboveRecommended) {
          cust.sawAboveRecommended = true;
          cust.bestPriceTone = 'pricey';
          this.showCustomerReaction(cust, 'Melebihi rekomendasi!', 'warn', 0);
        } else if (!cust.sawAboveRecommended) {
          if (ratio <= 0.85) {
            cust.bestPriceTone = 'cheap';
          } else if (cust.bestPriceTone !== 'cheap') {
            cust.bestPriceTone = 'fair';
          }
        }

        let takenFromSlot = 0;
        while (
          cust.basket.length < cust.desiredCount &&
          takenFromSlot < limitForSlot &&
          slot.count > 0 &&
          slot.productId
        ) {
          const taken = this.removeOneItemFromSlot(slot);
          if (taken) {
            if (this.coopClient.getRole() === 'host') {
              this.coopClient.sendCustomerTook(slot.shelfIndex, slot.slotIndex);
            }
            takenFromSlot++;
            cust.basket.push({ productId: taken, price });
            const mini = this.modelFactory.createProductMesh(taken, 0.55);
            mini.position.set((cust.basket.length - 2) * 0.08, 0, 0);
            cust.parts.basketItemsGroup.add(mini);
          }
        }
      }
    }

    // If customer still wants more items, walk to another stocked shelf slot (up to 3 shelf stops, 4 on big basket days)
    const maxStops =
      this.dailyEvent === 'payday_boom' || this.dailyEvent === 'rainy_day' ? 4 : 3;
    if (cust.basket.length < cust.desiredCount && cust.visitedSlots.size < maxStops) {
      const nextSlot = this.pickWeightedSlot(this.shelfSlots, cust.visitedSlots, true);
      if (nextSlot) {
        cust.visitedSlots.add(nextSlot);
        cust.targetShelfSlot = nextSlot;
        const nextSpot = this.getSlotCustomerStandPos(nextSlot);
        cust.phase = 'browsing';
        cust.waypoints = this.buildAislePath(cust.parts.group.position, nextSpot);
        return;
      }
    }

    if (cust.basket.length === 0) {
      if (cust.sawOverpriced || cust.sawAboveRecommended) {
        this.showCustomerReaction(cust, 'Melebihi rekomendasi!', 'bad', -0.2);
        this.showToast(`${cust.name} batal belanja karena harga melebihi rekomendasi!`);
      } else {
        this.showCustomerReaction(cust, 'Barang habis!', 'warn', -0.15);
      }
      cust.phase = 'leaving';
      cust.waypoints = this.buildExitPath(cust.parts.group.position);
      return;
    }

    // Show immediate price reaction above head (complaints strictly override cheap/fair)
    if (cust.sawOverpriced) {
      this.showCustomerReaction(cust, 'Terlalu mahal!', 'bad', -0.1);
      this.showToast(`${cust.name} mengeluh ada harga yang jauh di atas rekomendasi!`);
    } else if (cust.sawAboveRecommended) {
      this.showCustomerReaction(cust, 'Melebihi rekomendasi!', 'warn', -0.06);
      this.showToast(`${cust.name} mengeluh harga melebihi rekomendasi!`);
    } else if (cust.bestPriceTone === 'cheap') {
      this.showCustomerReaction(cust, 'Murah banget!', 'good', 0.1);
    } else {
      this.showCustomerReaction(cust, 'Harga pas!', 'good', 0.04);
    }

    // Walk to dynamic queue spot
    const queuingCount = this.customers.filter(
      (c) => c.phase === 'queuing' || c.phase === 'at_register' || c.phase === 'paying'
    ).length;
    cust.queueIndex = queuingCount;
    cust.phase = 'queuing';

    const qPos = this.getQueuePosition(cust.queueIndex);
    cust.waypoints = this.buildQueuePath(cust.parts.group.position, qPos);
  }

  private advanceCustomerQueue() {
    const queued = this.customers
      .filter((c) => c.phase === 'queuing')
      .sort((a, b) => a.queueIndex - b.queueIndex);

    queued.forEach((cust, idx) => {
      cust.queueIndex = idx;
      const qPos = this.getQueuePosition(idx);
      if (cust.parts.group.position.x > 1.35) {
        cust.waypoints = [qPos];
      } else {
        cust.waypoints = this.buildQueuePath(cust.parts.group.position, qPos);
      }
    });
  }

  private beginCheckoutForCustomer(cust: CustomerEntity) {
    this.activeCustomer = cust;
    cust.phase = 'at_register';
    cust.patienceRemaining = cust.maxPatience;
    cust.patienceWarned = false;
    cust.parts.statusMesh.visible = true;
    this.updateCustomerPatienceVisual(cust);

    if (cust.paymentMethod === 'cash') {
      const total = cust.basket.reduce((s, b) => s + b.price, 0);
      // Pick realistic Rupiah bill(s) tendered by customer >= total
      const billCandidates = [20000, 50000, 100000, 150000, 200000].filter((v) => v >= total);
      if (billCandidates.length > 0 && Math.random() < 0.85) {
        cust.cashGiven = billCandidates[0];
      } else {
        cust.cashGiven = Math.ceil(total / 10000) * 10000;
      }
    } else {
      cust.cashGiven = 0;
    }

    // Place items on conveyor belt!
    this.beltItems = cust.basket.map((item, idx) => {
      const def = PRODUCTS[item.productId];
      const mesh = this.modelFactory.createProductMesh(item.productId, 1.0);
      const spot = this.checkoutRig.itemSpots[idx % this.checkoutRig.itemSpots.length].clone();
      mesh.position.copy(spot);

      const hitMesh = new THREE.Mesh(
        this.modelFactory.getCheckoutItemHitGeo(),
        this.modelFactory.getHiddenHitMat()
      );
      hitMesh.position.y = 0.17;
      hitMesh.userData = { interactType: 'checkout_item', checkoutItemIndex: idx };
      mesh.add(hitMesh);

      this.checkoutRig.group.add(mesh);
      mesh.updateMatrixWorld(true);
      this.interactables.push(hitMesh);

      return {
        productId: item.productId,
        name: def.shortName,
        price: item.price,
        scanned: false,
        mesh,
        hitMesh,
        targetPos: spot.clone(),
      };
    });

    // Clear customer basket visual since items are now on the belt
    while (cust.parts.basketItemsGroup.children.length > 0) {
      const child = cust.parts.basketItemsGroup.children[0];
      cust.parts.basketItemsGroup.remove(child);
      this.disposeEphemeralObject(child);
    }

    this.refreshPosScreen();
    this.hudDirty = true;
  }

  private updateCheckoutVisuals(delta: number) {
    if (this.beltItems.length === 0 && this.cashDrawerBounce <= 0) return;

    let hasUnscanned = false;
    for (let i = 0; i < this.beltItems.length; i++) {
      const item = this.beltItems[i];
      item.mesh.position.x = THREE.MathUtils.damp(item.mesh.position.x, item.targetPos.x, 10, delta);
      item.mesh.position.z = THREE.MathUtils.damp(item.mesh.position.z, item.targetPos.z, 10, delta);
      if (!item.scanned) hasUnscanned = true;
    }

    if (this.cashDrawerBounce > 0) {
      this.cashDrawerBounce = Math.max(0, this.cashDrawerBounce - delta * 4);
      this.checkoutRig.cashDrawerMesh.position.z =
        0.2 + Math.sin(this.cashDrawerBounce * Math.PI) * 0.18;
    }

    // Subtle conveyor scroll when items are being scanned
    if (hasUnscanned) {
      this.checkoutRig.conveyorTexture.offset.y -= delta * 0.15;
    }
  }

  private getCheckoutState(): CheckoutDisplayState {
    if (!this.activeCustomer) {
      return {
        active: false,
        customerName: '',
        items: [],
        scannedTotal: 0,
        totalAmount: 0,
        allScanned: false,
        paymentMethod: 'cash',
        cashGiven: 0,
      };
    }

    const items = this.beltItems.map((i) => ({
      productId: i.productId,
      name: i.name,
      price: i.price,
      scanned: i.scanned,
    }));
    const scannedTotal = items.filter((i) => i.scanned).reduce((acc, i) => acc + i.price, 0);
    const totalAmount = items.reduce((acc, i) => acc + i.price, 0);
    const allScanned = items.length > 0 && items.every((i) => i.scanned);

    return {
      active: true,
      customerName: this.activeCustomer.name,
      items,
      scannedTotal,
      totalAmount,
      allScanned,
      paymentMethod: this.activeCustomer.paymentMethod,
      cashGiven: this.activeCustomer.cashGiven,
      patienceRemaining: Math.max(0, this.activeCustomer.patienceRemaining),
      patienceMax: this.activeCustomer.maxPatience,
    };
  }

  private refreshPosScreen() {
    drawPosScreenCanvas(this.checkoutRig.posCanvas, this.getCheckoutState(), this.storeName);
    this.checkoutRig.posTexture.needsUpdate = true;
  }

  private emitHudState() {
    if (this.inventoryHudDirty) {
      const shelfStockCounts = createEmptyProductCounts();
      for (let i = 0; i < this.shelfSlots.length; i++) {
        const s = this.shelfSlots[i];
        if (s.productId) {
          shelfStockCounts[s.productId] += s.count;
        }
      }

      const warehouseBoxCounts = createEmptyProductCounts();
      for (let i = 0; i < this.crates.length; i++) {
        warehouseBoxCounts[this.crates[i].productId] += 1;
      }

      const shelves: ShelfStatusHud[] = SHELF_BAYS.map((cfg) => {
        const installed = this.installedShelves.find((s) => s.bayIndex === cfg.index);
        const layout = this.getShelfLayout(cfg.index);
        let stockedItemCount = 0;
        if (installed) {
          for (let j = 0; j < installed.slots.length; j++) {
            stockedItemCount += installed.slots[j].count;
          }
        }
        return {
          bayIndex: cfg.index,
          category: cfg.category,
          label: cfg.label,
          tier: installed ? installed.tier : null,
          slotCount: installed ? installed.slots.length : 0,
          stockedItemCount,
          requiredExpansion: cfg.requiredExpansion,
          x: layout.x,
          z: layout.z,
          rotY: layout.rotY,
        };
      });

      this.cachedShelfStockCounts = shelfStockCounts;
      this.cachedWarehouseBoxCounts = warehouseBoxCounts;
      this.cachedShelvesHud = shelves;
      this.inventoryHudDirty = false;
    }

    if (this.salesHistoryDirty) {
      this.cachedSalesHistory = this.salesHistory.map((rec) => ({
        ...rec,
        productSales: { ...rec.productSales },
      }));
      this.salesHistoryDirty = false;
    }

    if (this.pricesHudDirty) {
      this.cachedPricesHud = { ...this.prices };
      this.cachedMarketPricesHud = { ...this.marketPrices };
      this.cachedWholesalePricesHud = { ...this.wholesalePrices };
      this.pricesHudDirty = false;
    }

    if (this.productSalesHudDirty) {
      this.cachedDayProductSalesHud = { ...this.dayProductSales };
      this.productSalesHudDirty = false;
    }

    if (this.saveSlotsDirty) {
      this.cachedSaveSlotSummaries = this.readSaveSlotSummaries();
      this.saveSlotsDirty = false;
    }

    const levelProgress = getStoreLevelProgress(this.storeXp);
    const warehouseStaffHud: WarehouseStaffHudItem[] = WAREHOUSE_STAFF_CATALOG.map((def) => {
      const hired = this.hiredStaff.find((s) => s.id === def.id);
      const ent = this.staffEntities.get(def.id);
      return {
        id: def.id,
        name: def.name,
        shortName: def.shortName,
        badge: def.badge,
        dailyWage: def.dailyWage,
        hired: Boolean(hired),
        active: Boolean(hired?.active),
        phase: ent?.phase ?? 'idle',
        statusText: hired
          ? hired.active
            ? ent?.statusText || 'Siaga di gudang'
            : 'Sedang istirahat'
          : 'Belum direkrut',
        heldProductId: ent?.heldBox?.productId ?? null,
        heldCount: ent?.heldBox?.count ?? 0,
      };
    });

    this.onHudUpdate({
      balance: this.balance,
      day: this.day,
      dailyEvent: this.dailyEvent,
      minuteOfDay: this.minuteOfDay,
      isStoreClosing: this.isStoreClosing,
      isPointerLocked: this.isPointerLocked,
      hasStarted: this.hasStarted,
      activeModal: this.activeModal,
      heldBox: this.heldBox ? { ...this.heldBox } : null,
      hoverTarget: this.currentHover ? { ...this.currentHover } : null,
      checkout: this.getCheckoutState(),
      prices: this.cachedPricesHud,
      marketPrices: this.cachedMarketPricesHud,
      wholesalePrices: this.cachedWholesalePricesHud,
      shelfStockCounts: this.cachedShelfStockCounts,
      warehouseBoxCounts: this.cachedWarehouseBoxCounts,
      dayProductSales: this.cachedDayProductSalesHud,
      salesHistory: this.cachedSalesHistory,
      toastMessage: this.toastMessage,
      daySummary: this.daySummary,
      editingPriceProduct: this.editingPriceProduct,
      dayRevenue: this.dayRevenue,
      dayExpenses: this.dayExpenses,
      storeRating: this.getEffectiveRating(),
      storeXp: this.storeXp,
      storeLevel: levelProgress.level,
      storeLevelCurrentXp: levelProgress.currentLevelXp,
      storeLevelNextXp: levelProgress.nextLevelXp,
      unlockedLicenses: [...this.unlockedLicenses],
      warehouseStaff: warehouseStaffHud,
      hasSavedProgress: this.hasSavedProgress,
      activeSaveSlot: this.activeSaveSlot,
      saveSlots: this.cachedSaveSlotSummaries,
      timeScale: this.timeScale,
      activeCustomersCount: this.customers.length,
      isTouchMode: this.isTouchMode,
      graphicsQuality: this.graphicsQuality,
      fpsLimit: this.fpsLimit,
      touchSensitivity: this.touchSensitivity,
      expansionLevel: this.expansionLevel,
      shelves: this.cachedShelvesHud,
      storeName: this.storeName,
      floorTheme: this.floorTheme,
      wallTheme: this.wallTheme,
      unlockedFloorThemes: [...this.unlockedFloorThemes],
      unlockedWallThemes: [...this.unlockedWallThemes],
      ownedDecorations: [...this.ownedDecorations],
      activeDecorations: [...this.activeDecorations],
      ambianceBonus: this.getAmbianceBonus(),
      movingShelf: this.movingShelf ? { ...this.movingShelf } : null,
      coop: {
        enabled: this.coopClient.isActiveCoop(),
        role: this.coopClient.getRole(),
        roomCode: this.coopClient.getRoomCode(),
        connected: this.coopConnected,
        playerId: this.coopClient.getPlayerId(),
        playerName: this.coopClient.getPlayerName(),
        players: this.coopPlayersList,
      },
      webglError: this.webglError,
    });
    this.hudDirty = false;
    this.lastHudEmitTime = performance.now();
  }

  // ==================== WAREHOUSE STAFF (RESTOCKER AI) ====================

  private getStaffStandbyPosition(staffId: WarehouseStaffId): THREE.Vector3 {
    const idx = WAREHOUSE_STAFF_CATALOG.findIndex((s) => s.id === staffId);
    const safeIdx = idx >= 0 ? idx : 0;
    return new THREE.Vector3(-4.95 - safeIdx * 0.65, 0, 2.75);
  }

  private createStaffEntity(staffId: WarehouseStaffId, spawnPos: THREE.Vector3): StaffEntity {
    const def = WAREHOUSE_STAFF_BY_ID[staffId];
    const parts = this.modelFactory.createWarehouseStaffModel(def.shortName, def.vestColor);
    parts.group.position.copy(spawnPos);
    parts.group.rotation.y = 0;
    this.scene.add(parts.group);
    return {
      id: staffId,
      parts,
      phase: 'idle',
      statusText: 'Siaga di gudang',
      waypoints: [],
      targetCrateId: null,
      targetShelfSlot: null,
      heldBox: null,
      heldBoxVisualProductId: null,
      waitTimer: 0,
      walkCycle: 0,
      actionCooldown: 0,
      standbyPos: spawnPos.clone(),
    };
  }

  private removeStaffEntity(staffId: WarehouseStaffId) {
    const existing = this.staffEntities.get(staffId);
    if (!existing) return;
    this.scene.remove(existing.parts.group);
    existing.parts.nametagTexture.dispose();
    this.disposeEphemeralObject(existing.parts.group);
    this.staffEntities.delete(staffId);
  }

  private clearWarehouseStaffEntities() {
    Array.from(this.staffEntities.keys()).forEach((id) => {
      this.removeStaffEntity(id);
    });
  }

  private syncWarehouseStaffEntities() {
    if (this.coopClient?.getRole() === 'guest') return;
    const activeIds = new Set<WarehouseStaffId>();
    this.hiredStaff.forEach((s) => {
      if (s.active) activeIds.add(s.id);
    });

    activeIds.forEach((id) => {
      if (!this.staffEntities.has(id)) {
        const standby = this.getStaffStandbyPosition(id);
        this.staffEntities.set(id, this.createStaffEntity(id, standby));
      }
    });

    Array.from(this.staffEntities.keys()).forEach((id) => {
      if (!activeIds.has(id)) {
        this.removeStaffEntity(id);
      }
    });
  }

  private updateStaffHeldBoxVisual(staff: StaffEntity, heldBox: HeldBoxState | null) {
    this.updateEntityHeldBoxVisual(staff.parts, staff.heldBoxVisualProductId ?? null, heldBox, (pid) => {
      staff.heldBoxVisualProductId = pid;
    });
  }

  private updateEntityHeldBoxVisual(
    parts: RemotePlayerMeshParts,
    currentVisualProductId: ProductId | null,
    heldBox: HeldBoxState | null,
    setVisualProductId: (pid: ProductId | null) => void
  ) {
    if (!heldBox) {
      while (parts.heldBoxGroup.children.length > 0) {
        const child = parts.heldBoxGroup.children[0];
        parts.heldBoxGroup.remove(child);
        this.disposeEphemeralObject(child);
      }
      setVisualProductId(null);
      parts.leftArm.rotation.x = 0;
      parts.rightArm.rotation.x = 0;
      return;
    }

    const visibleCount = Math.min(heldBox.count, 6);
    const existingBox = parts.heldBoxGroup.children[0];
    if (existingBox && currentVisualProductId === heldBox.productId) {
      const itemsGroup = existingBox.getObjectByName('crateItems');
      if (itemsGroup) {
        for (let i = 0; i < itemsGroup.children.length; i++) {
          itemsGroup.children[i].visible = i < visibleCount;
        }
      }
      parts.leftArm.rotation.x = -0.7;
      parts.rightArm.rotation.x = -0.7;
      return;
    }

    while (parts.heldBoxGroup.children.length > 0) {
      const child = parts.heldBoxGroup.children[0];
      parts.heldBoxGroup.remove(child);
      this.disposeEphemeralObject(child);
    }

    const boxMesh = this.modelFactory.createCrateMesh(heldBox.productId, 6, false);
    boxMesh.scale.setScalar(0.62);
    boxMesh.children.forEach((c) => {
      if (c instanceof THREE.Mesh && c.material instanceof THREE.MeshBasicMaterial && c.material.transparent) {
        c.visible = false;
      }
    });
    const itemsGroup = boxMesh.getObjectByName('crateItems');
    if (itemsGroup) {
      for (let i = 0; i < itemsGroup.children.length; i++) {
        itemsGroup.children[i].visible = i < visibleCount;
      }
    }
    parts.heldBoxGroup.add(boxMesh);
    setVisualProductId(heldBox.productId);
    parts.leftArm.rotation.x = -0.7;
    parts.rightArm.rotation.x = -0.7;
  }

  private findBestShelfSlotForProduct(
    productId: ProductId,
    excludeStaffId?: WarehouseStaffId
  ): ShelfSlotRef | null {
    const claimedSlots = new Set<ShelfSlotRef>();
    this.staffEntities.forEach((other, otherId) => {
      if (otherId !== excludeStaffId && other.targetShelfSlot) {
        claimedSlots.add(other.targetShelfSlot);
      }
    });

    // Priority 1: Top up non-full slots already containing the same product
    let fallbackMatch: ShelfSlotRef | null = null;
    for (let i = 0; i < this.shelfSlots.length; i++) {
      const slot = this.shelfSlots[i];
      if (slot.productId === productId && slot.count > 0 && slot.count < slot.maxCount) {
        if (!claimedSlots.has(slot)) return slot;
        if (!fallbackMatch) fallbackMatch = slot;
      }
    }
    if (fallbackMatch) return fallbackMatch;

    // Priority 2: Fill empty compatible slots
    let fallbackEmpty: ShelfSlotRef | null = null;
    for (let i = 0; i < this.shelfSlots.length; i++) {
      const slot = this.shelfSlots[i];
      if (
        (slot.productId === null || slot.count === 0) &&
        canPlaceProductInShelfCategory(productId, slot.category)
      ) {
        if (!claimedSlots.has(slot)) return slot;
        if (!fallbackEmpty) fallbackEmpty = slot;
      }
    }
    return fallbackEmpty;
  }

  private buildStaffFromWarehousePath(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    const path: THREE.Vector3[] = [];
    if (from.x < -3.8 && from.z > 2.7) {
      const hub = new THREE.Vector3(-5.0, 0, 2.6);
      path.push(hub);
      path.push(...this.buildAislePath(hub, to));
      return path;
    }
    return this.buildAislePath(from, to);
  }

  private buildStaffReturnToWarehousePath(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    const hub = new THREE.Vector3(-5.0, 0, 2.6);
    if (from.x < -3.8 && from.z > 2.3) {
      return [to.clone()];
    }
    const path = this.buildAislePath(from, hub);
    path.push(to.clone());
    return path;
  }

  private routeStaffToBestShelf(staff: StaffEntity) {
    if (!staff.heldBox || staff.heldBox.count <= 0) {
      staff.heldBox = null;
      this.updateStaffHeldBoxVisual(staff, null);
      staff.targetShelfSlot = null;
      staff.phase = 'idle';
      staff.statusText = 'Siaga di gudang';
      staff.waypoints = this.buildStaffReturnToWarehousePath(staff.parts.group.position, staff.standbyPos);
      return;
    }

    const slot = this.findBestShelfSlotForProduct(staff.heldBox.productId, staff.id);
    const prod = PRODUCTS[staff.heldBox.productId];
    if (!slot) {
      staff.targetShelfSlot = null;
      staff.phase = 'returning_crate';
      staff.statusText = `Rak penuh · kembalikan ${prod.shortName}`;
      const dropPos = this.findNextWarehouseCratePos();
      staff.waypoints = this.buildStaffReturnToWarehousePath(
        staff.parts.group.position,
        new THREE.Vector3(dropPos.x, 0, dropPos.z)
      );
      return;
    }

    staff.targetShelfSlot = slot;
    staff.phase = 'to_shelf';
    staff.statusText = `Menuju rak untuk ${prod.shortName}`;
    const standPos = this.getSlotCustomerStandPos(slot);
    staff.waypoints = this.buildStaffFromWarehousePath(staff.parts.group.position, standPos);
  }

  private updateWarehouseStaff(delta: number) {
    if (!this.hasStarted || this.staffEntities.size === 0) return;

    this.staffEntities.forEach((staff) => {
      const def = WAREHOUSE_STAFF_BY_ID[staff.id];
      if (!def) return;

      if (staff.actionCooldown > 0) {
        staff.actionCooldown = Math.max(0, staff.actionCooldown - delta);
      }

      if (staff.waypoints.length > 0) {
        const target = staff.waypoints[0];
        _toTarget.subVectors(target, staff.parts.group.position);
        _toTarget.y = 0;
        const dist = _toTarget.length();

        if (dist < 0.14) {
          staff.parts.group.position.x = target.x;
          staff.parts.group.position.z = target.z;
          staff.waypoints.shift();
          if (staff.waypoints.length === 0) {
            this.onStaffWaypointsCompleted(staff);
          }
        } else {
          _toTarget.normalize();
          const speed = def.walkSpeed * (this.timeScale === 3 ? 1.65 : 1.0);
          staff.parts.group.position.addScaledVector(_toTarget, Math.min(dist, speed * delta));

          const targetAngle = Math.atan2(_toTarget.x, _toTarget.z);
          const angleDiff = Math.atan2(
            Math.sin(targetAngle - staff.parts.group.rotation.y),
            Math.cos(targetAngle - staff.parts.group.rotation.y)
          );
          staff.parts.group.rotation.y += angleDiff * (1 - Math.exp(-12 * delta));

          staff.walkCycle += delta * 9.5;
          const swing = Math.sin(staff.walkCycle) * 0.52;
          staff.parts.leftLeg.rotation.x = swing;
          staff.parts.rightLeg.rotation.x = -swing;
          if (!staff.heldBox) {
            staff.parts.leftArm.rotation.x = -swing * 0.45;
            staff.parts.rightArm.rotation.x = swing * 0.45;
          }
        }
        return;
      }

      // Idle legs when stationary
      staff.parts.leftLeg.rotation.x = THREE.MathUtils.damp(staff.parts.leftLeg.rotation.x, 0, 10, delta);
      staff.parts.rightLeg.rotation.x = THREE.MathUtils.damp(staff.parts.rightLeg.rotation.x, 0, 10, delta);
      if (!staff.heldBox) {
        staff.parts.leftArm.rotation.x = THREE.MathUtils.damp(staff.parts.leftArm.rotation.x, 0, 10, delta);
        staff.parts.rightArm.rotation.x = THREE.MathUtils.damp(staff.parts.rightArm.rotation.x, 0, 10, delta);
      }

      if (staff.actionCooldown > 0) return;

      if (staff.phase === 'idle') {
        if (staff.heldBox && staff.heldBox.count > 0) {
          this.routeStaffToBestShelf(staff);
          return;
        }
        staff.waitTimer -= delta;
        if (staff.waitTimer > 0) return;
        staff.waitTimer = 0.65;

        const claimedCrates = new Set<string>();
        this.staffEntities.forEach((other, otherId) => {
          if (otherId !== staff.id && other.targetCrateId) {
            claimedCrates.add(other.targetCrateId);
          }
        });

        let chosenCrate: CrateEntity | null = null;
        for (let i = 0; i < this.crates.length; i++) {
          const crate = this.crates[i];
          if (crate.count <= 0 || claimedCrates.has(crate.id)) continue;
          if (this.findBestShelfSlotForProduct(crate.productId, staff.id)) {
            chosenCrate = crate;
            break;
          }
        }

        if (chosenCrate) {
          staff.targetCrateId = chosenCrate.id;
          staff.phase = 'to_crate';
          staff.statusText = `Ambil kotak ${PRODUCTS[chosenCrate.productId].shortName}`;
          const targetPos = new THREE.Vector3(chosenCrate.group.position.x, 0, chosenCrate.group.position.z);
          staff.waypoints = this.buildStaffReturnToWarehousePath(staff.parts.group.position, targetPos);
          this.hudDirty = true;
        } else if (staff.statusText !== 'Siaga di gudang') {
          staff.statusText = 'Siaga di gudang';
          this.hudDirty = true;
        }
      } else if (staff.phase === 'to_crate') {
        const crateIdx = this.crates.findIndex((c) => c.id === staff.targetCrateId);
        if (crateIdx === -1) {
          staff.targetCrateId = null;
          staff.phase = 'idle';
          staff.statusText = 'Siaga di gudang';
          return;
        }
        const crate = this.crates[crateIdx];
        if (this.coopClient.isActiveCoop()) {
          staff.actionCooldown = 0.9;
          this.coopClient.sendAction({
            kind: 'staff_pickup_crate',
            staffId: staff.id,
            crateId: crate.id,
          });
        } else {
          this.scene.remove(crate.group);
          this.disposeEphemeralObject(crate.group);
          const intIdx = this.interactables.indexOf(crate.hitMesh);
          if (intIdx !== -1) this.interactables.splice(intIdx, 1);
          this.crates.splice(crateIdx, 1);
          this.productInstancesDirty = true;
          this.inventoryHudDirty = true;

          staff.heldBox = {
            productId: crate.productId,
            count: crate.count,
            maxCount: crate.maxCount,
          };
          staff.targetCrateId = null;
          this.updateStaffHeldBoxVisual(staff, staff.heldBox);
          this.routeStaffToBestShelf(staff);
          this.hudDirty = true;
        }
      } else if (staff.phase === 'stocking') {
        if (!staff.heldBox || staff.heldBox.count <= 0) {
          staff.heldBox = null;
          this.updateStaffHeldBoxVisual(staff, null);
          staff.targetShelfSlot = null;
          staff.phase = 'idle';
          staff.statusText = 'Siaga di gudang';
          staff.waypoints = this.buildStaffReturnToWarehousePath(staff.parts.group.position, staff.standbyPos);
          this.hudDirty = true;
          return;
        }

        const slot = staff.targetShelfSlot;
        const slotStillValid =
          slot &&
          canPlaceProductInShelfCategory(staff.heldBox.productId, slot.category) &&
          (!slot.productId || slot.productId === staff.heldBox.productId || slot.count === 0) &&
          slot.count < slot.maxCount;

        if (!slotStillValid) {
          this.routeStaffToBestShelf(staff);
          return;
        }

        if (slot.category === 'fridge') {
          const fridge = this.installedShelves.find((s) => s.bayIndex === slot.shelfIndex);
          if (fridge) {
            fridge.customerOpenTimer = Math.max(fridge.customerOpenTimer ?? 0, 0.85);
          }
        }

        staff.waitTimer -= delta;
        if (staff.waitTimer > 0) return;
        staff.waitTimer = def.placeInterval / (this.timeScale === 3 ? 1.65 : 1.0);

        if (this.coopClient.isActiveCoop()) {
          staff.actionCooldown = 0.8;
          this.coopClient.sendAction({
            kind: 'staff_place_on_shelf',
            staffId: staff.id,
            shelfIndex: slot.shelfIndex,
            slotIndex: slot.slotIndex,
            productId: staff.heldBox.productId,
            amount: 1,
          });
        } else if (this.placeItemOnSlot(slot, staff.heldBox.productId, 1)) {
          staff.heldBox.count -= 1;
          if (staff.heldBox.count <= 0) {
            staff.heldBox = null;
            staff.targetShelfSlot = null;
            staff.phase = 'idle';
            staff.statusText = 'Siaga di gudang';
            staff.waypoints = this.buildStaffReturnToWarehousePath(staff.parts.group.position, staff.standbyPos);
          }
          this.updateStaffHeldBoxVisual(staff, staff.heldBox);
          this.hudDirty = true;
        } else {
          this.routeStaffToBestShelf(staff);
        }
      } else if (staff.phase === 'returning_crate') {
        if (!staff.heldBox || staff.heldBox.count <= 0) {
          staff.heldBox = null;
          this.updateStaffHeldBoxVisual(staff, null);
          staff.phase = 'idle';
          staff.statusText = 'Siaga di gudang';
          return;
        }
        const dropPos = this.findNextWarehouseCratePos();
        if (this.coopClient.isActiveCoop()) {
          staff.actionCooldown = 0.9;
          this.coopClient.sendAction({
            kind: 'staff_drop_crate',
            staffId: staff.id,
            x: dropPos.x,
            y: dropPos.y,
            z: dropPos.z,
            rotY: dropPos.rotY,
            productId: staff.heldBox.productId,
            count: staff.heldBox.count,
            maxCount: staff.heldBox.maxCount,
          });
        } else {
          this.spawnCrate(staff.heldBox.productId, {
            count: staff.heldBox.count,
            x: dropPos.x,
            y: dropPos.y,
            z: dropPos.z,
            rotY: dropPos.rotY,
          });
          staff.heldBox = null;
          this.updateStaffHeldBoxVisual(staff, null);
          staff.phase = 'idle';
          staff.statusText = 'Siaga di gudang';
          staff.waypoints = this.buildStaffReturnToWarehousePath(staff.parts.group.position, staff.standbyPos);
          this.hudDirty = true;
        }
      }
    });
  }

  private onStaffWaypointsCompleted(staff: StaffEntity) {
    if (staff.phase === 'to_shelf' && staff.targetShelfSlot && staff.heldBox) {
      const bayRotY = this.getShelfLayout(staff.targetShelfSlot.shelfIndex).rotY;
      staff.parts.group.rotation.y = bayRotY + Math.PI;
      staff.phase = 'stocking';
      staff.statusText = `Menata ${PRODUCTS[staff.heldBox.productId].shortName} ke rak`;
      staff.waitTimer = 0.25;
      if (staff.targetShelfSlot.category === 'fridge') {
        const fridge = this.installedShelves.find((s) => s.bayIndex === staff.targetShelfSlot?.shelfIndex);
        if (fridge) {
          fridge.customerOpenTimer = Math.max(fridge.customerOpenTimer ?? 0, 0.9);
        }
      }
      this.hudDirty = true;
    } else if (staff.phase === 'idle') {
      staff.parts.group.rotation.y = 0;
    }
  }

  private updateGuestWarehouseStaff(delta: number) {
    this.staffEntities.forEach((staff) => {
      if (!staff.targetPos) return;
      const dx = staff.targetPos.x - staff.parts.group.position.x;
      const dz = staff.targetPos.z - staff.parts.group.position.z;
      const dist = Math.hypot(dx, dz);

      staff.parts.group.position.x = THREE.MathUtils.damp(staff.parts.group.position.x, staff.targetPos.x, 10, delta);
      staff.parts.group.position.z = THREE.MathUtils.damp(staff.parts.group.position.z, staff.targetPos.z, 10, delta);

      if (staff.targetRotY !== undefined) {
        let diff = ((staff.targetRotY - staff.parts.group.rotation.y + Math.PI) % (Math.PI * 2)) - Math.PI;
        if (diff < -Math.PI) diff += Math.PI * 2;
        staff.parts.group.rotation.y += diff * Math.min(1, delta * 12);
      }

      if (dist > 0.03) {
        staff.walkCycle += delta * 9.5;
        const swing = Math.sin(staff.walkCycle) * 0.52;
        staff.parts.leftLeg.rotation.x = swing;
        staff.parts.rightLeg.rotation.x = -swing;
        if (!staff.heldBox) {
          staff.parts.leftArm.rotation.x = -swing * 0.45;
          staff.parts.rightArm.rotation.x = swing * 0.45;
        }
      } else {
        staff.parts.leftLeg.rotation.x = THREE.MathUtils.damp(staff.parts.leftLeg.rotation.x, 0, 10, delta);
        staff.parts.rightLeg.rotation.x = THREE.MathUtils.damp(staff.parts.rightLeg.rotation.x, 0, 10, delta);
        if (!staff.heldBox) {
          staff.parts.leftArm.rotation.x = THREE.MathUtils.damp(staff.parts.leftArm.rotation.x, 0, 10, delta);
          staff.parts.rightArm.rotation.x = THREE.MathUtils.damp(staff.parts.rightArm.rotation.x, 0, 10, delta);
        }
      }
    });
  }

  private afterDraw(cb: () => void) {
    if (this.disposed || this.contextLost) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || gl.isContextLost()) return;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed || this.contextLost) {
        if (sync) {
          try {
            gl.deleteSync(sync);
          } catch {
            // ignore
          }
        }
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private scheduleNextTick() {
    if (this.disposed || this.contextLost) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick());
    } else {
      this.frameId = requestAnimationFrame(() => this.tick());
    }
  }

  private updateCameraLook(delta: number) {
    if (!this.hasStarted || this.activeModal !== 'none') return;
    if (this.yaw === this.targetYaw && this.pitch === this.targetPitch) return;

    if (this.isTouchMode) {
      const dy = Math.abs(this.targetYaw - this.yaw);
      const dp = Math.abs(this.targetPitch - this.pitch);
      if (dy < 0.00015 && dp < 0.00015) {
        this.yaw = this.targetYaw;
        this.pitch = this.targetPitch;
      } else {
        this.yaw = THREE.MathUtils.damp(this.yaw, this.targetYaw, 48, delta);
        this.pitch = THREE.MathUtils.damp(this.pitch, this.targetPitch, 48, delta);
      }
    } else {
      this.yaw = this.targetYaw;
      this.pitch = this.targetPitch;
    }
    this.camera.rotation.set(this.pitch, this.yaw, 0);
  }

  private tick() {
    if (this.disposed || this.contextLost || !this.initialized) return;

    const now = performance.now();
    if (this.fpsLimit > 0 && !this.isSoftwareGl) {
      const intervalMs = 1000 / this.fpsLimit;
      const toleranceMs = Math.min(3.5, intervalMs * 0.22);
      if (this.lastRenderPerfTime === 0) {
        this.lastRenderPerfTime = now;
      } else {
        const elapsed = now - this.lastRenderPerfTime;
        if (elapsed < intervalMs - toleranceMs) {
          this.scheduleNextTick();
          return;
        }
        this.lastRenderPerfTime =
          elapsed > intervalMs * 1.5 ? now : this.lastRenderPerfTime + intervalMs;
      }
    } else {
      this.lastRenderPerfTime = now;
    }

    const rawDelta = Math.max(0.001, (now - this.lastTime) / 1000);
    const delta = Math.min(0.05, rawDelta);
    this.lastTime = now;

    const isSimulationPaused =
      this.activeModal === 'summary' ||
      (!this.coopClient.isActiveCoop() && this.activeModal === 'paused');

    this.updateCameraLook(delta);
    this.updatePlayerMovement(delta);
    this.updateRaycaster(delta);
    if (this.movingShelf && this.activeModal === 'none') {
      this.updateMovingShelfPreview();
    }

    const isCoop = this.coopClient.isActiveCoop();
    const isCoopGuest = isCoop && this.coopClient.getRole() === 'guest';

    if (isCoop && this.hasStarted) {
      this.coopClient.sendMove(
        this.playerPos.x,
        this.playerPos.y,
        this.playerPos.z,
        this.yaw
      );
      this.updateRemotePlayers(delta);
    }

    if (!isSimulationPaused) {
      if (isCoopGuest) {
        this.updateGuestCustomers(delta);
        this.updateGuestWarehouseStaff(delta);
        this.updateCheckoutVisuals(delta);
        this.updateFridgeDoors(delta);
        const currentMinute = Math.floor(this.minuteOfDay);
        if (currentMinute !== this.lastClockMinute && this.clockHourHand && this.clockMinuteHand) {
          this.lastClockMinute = currentMinute;
          const hours = (this.minuteOfDay / 60) % 12;
          const mins = this.minuteOfDay % 60;
          this.clockHourHand.rotation.z = -(hours / 12) * Math.PI * 2;
          this.clockMinuteHand.rotation.z = -(mins / 60) * Math.PI * 2;
        }
      } else {
        this.updateDayTime(delta);
        this.updateCustomerSpawning(delta);
        this.updateCustomers(delta);
        this.updateWarehouseStaff(delta);
        this.updateCheckoutVisuals(delta);
        this.updateFridgeDoors(delta);
        if (isCoop && this.hasStarted) {
          this.coopSimEmitTimer += delta;
          if (this.coopSimEmitTimer >= 0.14) {
            this.coopSimEmitTimer = 0;
            this.coopClient.sendSimSnapshot(this.buildCoopSimSnapshot());
          }
        }
      }
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= delta;
      if (this.toastTimer <= 0) {
        this.toastMessage = null;
        this.hudDirty = true;
      }
    }

    if (this.hasStarted && this.activeModal === 'none' && !isCoopGuest) {
      this.autoSaveAccumulator += delta;
      if (this.autoSaveAccumulator >= 15.0) {
        this.autoSaveAccumulator = 0;
        if (this.saveDirty) {
          this.saveProgress();
        }
      }
    }

    const isActivelySwipingCamera =
      this.isTouchMode && this.activeLookTouchId !== null && this.lookTouchMoved;
    this.hudSyncAccumulator += delta;
    const routineIntervalReady = now - this.lastHudEmitTime >= 120;
    const patienceSec = this.activeCustomer
      ? Math.max(0, Math.ceil(this.activeCustomer.patienceRemaining))
      : -1;
    const patienceSecondChanged =
      this.activeCustomer !== null &&
      patienceSec !== this.lastPatienceEmitSec &&
      this.hudSyncAccumulator >= 0.45;
    if (
      (this.hudDirty && !isActivelySwipingCamera && (this.activeModal !== 'none' || routineIntervalReady)) ||
      (patienceSecondChanged && !isActivelySwipingCamera)
    ) {
      this.hudSyncAccumulator = 0;
      this.lastPatienceEmitSec = patienceSec;
      this.emitHudState();
    } else if (this.activeCustomer === null) {
      this.lastPatienceEmitSec = -1;
    }

    if (this.productInstancesDirty) {
      this.rebuildProductInstances();
    }

    const isCoveringModal =
      !this.hasStarted ||
      this.activeModal === 'computer' ||
      this.activeModal === 'summary' ||
      this.activeModal === 'paused';
    const stateChanged =
      this.lastRenderModal !== this.activeModal || this.lastRenderStarted !== this.hasStarted;

    let shouldRender = true;
    if (isCoveringModal && !stateChanged && this.forceRenderFrames <= 0) {
      shouldRender = false;
    }

    if (shouldRender) {
      if (this.forceRenderFrames > 0) {
        this.forceRenderFrames--;
      }
      if (this.renderer.shadowMap.enabled && !isSimulationPaused) {
        const sceneMoving =
          this.customers.length > 0 ||
          this.staffEntities.size > 0 ||
          this.remotePlayers.size > 0 ||
          Math.abs(this.playerVelX) > 0.05 ||
          Math.abs(this.playerVelZ) > 0.05 ||
          this.cashDrawerBounce > 0 ||
          this.beltItems.length > 0;
        if (sceneMoving) {
          this.shadowUpdateTimer += delta;
          if (this.shadowUpdateTimer >= 0.066) {
            this.shadowUpdateTimer = 0;
            this.renderer.shadowMap.needsUpdate = true;
          }
        }
      }
      this.modelFactory.flushPriceAtlas(this.renderer);
      this.renderer.render(this.scene, this.camera);
      this.lastRenderModal = this.activeModal;
      this.lastRenderStarted = this.hasStarted;
    }
    this.scheduleNextTick();
  }

  private disposeMaterialAndTextures(mat: THREE.Material) {
    if (mat.userData.shared) return;
    if (
      mat instanceof THREE.MeshStandardMaterial ||
      mat instanceof THREE.MeshLambertMaterial ||
      mat instanceof THREE.MeshBasicMaterial
    ) {
      mat.map?.dispose();
      if ('emissiveMap' in mat) mat.emissiveMap?.dispose();
      if ('roughnessMap' in mat) mat.roughnessMap?.dispose();
      if ('metalnessMap' in mat) mat.metalnessMap?.dispose();
      if ('normalMap' in mat) mat.normalMap?.dispose();
      mat.alphaMap?.dispose();
    }
    mat.dispose();
  }

  public dispose() {
    this.disposed = true;
    this.coopClient?.dispose();
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    if (!this.initialized) return;

    if (this.hasStarted && this.coopClient.getRole() !== 'guest') {
      this.saveProgressSync();
    }
    this.cancelPendingSave();

    window.removeEventListener('resize', this.handleResizeBound);
    window.visualViewport?.removeEventListener('resize', this.handleResizeBound);
    document.removeEventListener('fullscreenchange', this.handleResizeBound);
    document.removeEventListener('webkitfullscreenchange', this.handleResizeBound);
    window.removeEventListener('keydown', this.handleKeyDownBound);
    window.removeEventListener('keyup', this.handleKeyUpBound);
    window.removeEventListener('mousemove', this.handleMouseMoveBound);
    window.removeEventListener('mouseup', this.handleMouseUpBound);
    window.removeEventListener('blur', this.handleBlurBound);
    window.removeEventListener('beforeunload', this.handleBeforeUnloadBound);
    document.removeEventListener('visibilitychange', this.handleVisibilityChangeBound);
    this.renderer.domElement.removeEventListener('mousedown', this.handleMouseDownBound);
    this.renderer.domElement.removeEventListener('touchstart', this.handleTouchStartBound);
    this.renderer.domElement.removeEventListener('touchmove', this.handleTouchMoveBound);
    this.renderer.domElement.removeEventListener('touchend', this.handleTouchEndBound);
    this.renderer.domElement.removeEventListener('touchcancel', this.handleTouchEndBound);
    this.renderer.domElement.removeEventListener('contextmenu', this.handleContextMenuBound);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLostBound);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestoredBound);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChangeBound);
    document.removeEventListener('pointerlockerror', this.handlePointerLockErrorBound);

    this.scene.environment = null;
    this.envTexture?.dispose();
    this.envTexture = null;

    this.doorSignTexture?.dispose();
    this.structureFloorTex?.dispose();
    this.structureFloorTex = null;
    this.structureWallTex?.dispose();
    this.structureWallTex = null;
    this.disposeGhostMesh();
    this.decorationGroups.clear();
    this.checkoutRig?.posTexture?.dispose();
    this.checkoutRig?.conveyorTexture?.dispose();
    this.staticTextures.length = 0;

    this.scene.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        obj.dispose();
      }
      if (obj instanceof THREE.Mesh) {
        if (!obj.geometry.userData.shared) {
          obj.geometry.dispose();
        }
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => this.disposeMaterialAndTextures(m));
        } else {
          this.disposeMaterialAndTextures(obj.material);
        }
      } else if (obj instanceof THREE.Sprite) {
        obj.material.map?.dispose();
        obj.material.dispose();
      }
    });

    this.clearWarehouseStaffEntities();

    for (let i = 0; i < this.customerPartsPool.length; i++) {
      const pooled = this.customerPartsPool[i];
      pooled.reactionTexture.dispose();
      this.disposeEphemeralObject(pooled.group);
    }
    this.customerPartsPool.length = 0;

    this.productInstancedMeshes.forEach((mesh) => {
      this.scene.remove(mesh);
      mesh.dispose();
    });
    this.productInstancedMeshes.clear();
    this.productInstanceBuckets.clear();

    this.modelFactory.dispose();
    this.renderer.renderLists?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
