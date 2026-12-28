export type VehicleClassId = 'racing' | 'muscle' | 'pickup' | 'suv' | 'bus' | 'truck';

export interface VehicleVariantColors {
  body: string;
  stripe: string;
  accent: string;
}

export interface VehicleSpec {
  id: VehicleClassId;
  label: string;
  shortLabel: string;
  badgeColor: string;
  width: number;
  length: number;
  height: number;
  mass: number;
  cruiseZ: number;
  speedMul: number;
  grip: number;
  driftResponsiveness: number;
  aggression: number;
  lookahead: number;
  scoreValue: number;
  variants: readonly VehicleVariantColors[];
}

export const VEHICLE_CATALOG: Record<VehicleClassId, VehicleSpec> = {
  racing: {
    id: 'racing',
    label: 'APEX GT RACER',
    shortLabel: 'GT',
    badgeColor: '#ff4252',
    width: 2.08,
    length: 4.55,
    height: 1.18,
    mass: 0.88,
    cruiseZ: -56,
    speedMul: 1.32,
    grip: 27.5,
    driftResponsiveness: 1.28,
    aggression: 0.85,
    lookahead: 17,
    scoreValue: 450,
    variants: [
      { body: '#d91f32', stripe: '#f8f5ef', accent: '#181c24' },
      { body: '#1273de', stripe: '#ffd147', accent: '#101828' },
      { body: '#f0b41c', stripe: '#161922', accent: '#ff4a2e' },
    ],
  },
  muscle: {
    id: 'muscle',
    label: 'V8 INTERCEPTOR',
    shortLabel: 'V8',
    badgeColor: '#ffb32c',
    width: 2.12,
    length: 4.75,
    height: 1.32,
    mass: 1.08,
    cruiseZ: -49,
    speedMul: 1.2,
    grip: 24.5,
    driftResponsiveness: 1.15,
    aggression: 0.94,
    lookahead: 15,
    scoreValue: 350,
    variants: [
      { body: '#e59217', stripe: '#191b22', accent: '#ffe182' },
      { body: '#5f25b8', stripe: '#f0eef8', accent: '#ff52a8' },
      { body: '#189e82', stripe: '#121820', accent: '#80ffdf' },
    ],
  },
  pickup: {
    id: 'pickup',
    label: 'BAJA PICKUP',
    shortLabel: 'PKP',
    badgeColor: '#ff7a29',
    width: 2.28,
    length: 5.25,
    height: 1.78,
    mass: 1.32,
    cruiseZ: -42,
    speedMul: 1.07,
    grip: 21.8,
    driftResponsiveness: 0.98,
    aggression: 0.82,
    lookahead: 14,
    scoreValue: 300,
    variants: [
      { body: '#d6531e', stripe: '#20242c', accent: '#ffbf5e' },
      { body: '#c48d36', stripe: '#22262e', accent: '#f5ead3' },
      { body: '#276985', stripe: '#e8e4da', accent: '#f28b30' },
    ],
  },
  suv: {
    id: 'suv',
    label: 'TITAN SUV',
    shortLabel: 'SUV',
    badgeColor: '#2cd68d',
    width: 2.34,
    length: 5.05,
    height: 1.88,
    mass: 1.56,
    cruiseZ: -44,
    speedMul: 1.1,
    grip: 23.6,
    driftResponsiveness: 1.02,
    aggression: 0.96,
    lookahead: 15,
    scoreValue: 325,
    variants: [
      { body: '#1f7053', stripe: '#262b34', accent: '#8ff5c6' },
      { body: '#3e4a5e', stripe: '#181e28', accent: '#3ee8ff' },
      { body: '#8f2d38', stripe: '#232730', accent: '#ffae52' },
    ],
  },
  bus: {
    id: 'bus',
    label: 'EXPRESS BUS',
    shortLabel: 'BUS',
    badgeColor: '#3ec8ff',
    width: 2.66,
    length: 8.6,
    height: 2.86,
    mass: 2.15,
    cruiseZ: -34,
    speedMul: 0.92,
    grip: 20.6,
    driftResponsiveness: 0.78,
    aggression: 0.72,
    lookahead: 13,
    scoreValue: 475,
    variants: [
      { body: '#1f64b5', stripe: '#eceef2', accent: '#ffbf36' },
      { body: '#d43d2f', stripe: '#f2efe6', accent: '#ffd34e' },
    ],
  },
  truck: {
    id: 'truck',
    label: 'IRON RIG SEMI',
    shortLabel: 'RIG',
    badgeColor: '#c978ff',
    width: 2.74,
    length: 9.4,
    height: 3.18,
    mass: 2.55,
    cruiseZ: -31,
    speedMul: 0.88,
    grip: 19.8,
    driftResponsiveness: 0.72,
    aggression: 0.9,
    lookahead: 12,
    scoreValue: 550,
    variants: [
      { body: '#9e2626', stripe: '#dce2ea', accent: '#f5b82e' },
      { body: '#273a59', stripe: '#d4dbe4', accent: '#ff7034' },
    ],
  },
};

export const CONVOY_TEMPLATES_16: readonly VehicleClassId[] = [
  'racing',
  'pickup',
  'suv',
  'bus',
  'muscle',
  'truck',
  'racing',
  'pickup',
  'suv',
  'muscle',
  'truck',
  'racing',
  'bus',
  'suv',
  'pickup',
  'racing',
];

export const CONVOY_TEMPLATES_24: readonly VehicleClassId[] = [
  ...CONVOY_TEMPLATES_16,
  'muscle',
  'truck',
  'racing',
  'bus',
  'suv',
  'pickup',
  'truck',
  'racing',
];
