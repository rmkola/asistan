import * as Location from 'expo-location';

export interface Coords {
  lat: number;
  lng: number;
}

export async function ensureLocationPermission(): Promise<boolean> {
  const current = await Location.getForegroundPermissionsAsync();
  if (current.granted) return true;
  const asked = await Location.requestForegroundPermissionsAsync();
  return asked.granted;
}

/** Is modu acikken guncel konumu alir; gerekirse son bilinen konuma duser. */
export async function getCurrentCoords(): Promise<Coords | null> {
  try {
    const ok = await ensureLocationPermission();
    if (!ok) return null;
    const last = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60 * 1000, requiredAccuracy: 500 });
    if (last) {
      return { lat: last.coords.latitude, lng: last.coords.longitude };
    }
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  } catch {
    return null;
  }
}
