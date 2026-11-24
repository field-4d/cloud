export type Vec2 = {
  x: number;
  y: number;
};

export type Sensor = {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  lastSeen: string;
  tempC: number;
  humidityPct: number;
  ec: number;
  ph: number;
  co2ppm: number;
  batteryPct: number;
  LLA?: string;
};
