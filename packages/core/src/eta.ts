import type { EtaBasis } from "@bitebridge/shared";

const EARTH_RADIUS_KM = 6371;
const ROAD_DISTANCE_FACTOR = 1.3;
const AVERAGE_DELIVERY_SPEED_KMH = 22;
const MIN_TRAVEL_MINUTES = 5;

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface DeliveryEtaResult {
  estimatedPrepMinutes: number;
  estimatedTravelMinutes: number | null;
  estimatedTotalMinutes: number | null;
  distanceKm: number | null;
  etaBasis: EtaBasis;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Computes the great-circle Haversine distance in kilometers between two
 * geographic coordinates.
 */
export function haversineDistanceKm(a: Coordinates, b: Coordinates): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);

  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;

  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return EARTH_RADIUS_KM * c;
}

/**
 * Calculates deterministic delivery ETA:
 *   Total ETA = Food Preparation Time + Estimated Travel Time
 *
 * When customer coordinates are missing, returns prep-only timing with null
 * travel/total/distance fields and `etaBasis: "prep_only_no_user_coordinates"`.
 */
export function calculateDeliveryEta(params: {
  estimatedPrepMinutes: number;
  restaurantCoords: Coordinates;
  customerCoords?: { lat?: number | null; lng?: number | null } | null;
}): DeliveryEtaResult {
  const { estimatedPrepMinutes, restaurantCoords, customerCoords } = params;

  if (
    customerCoords?.lat === undefined ||
    customerCoords?.lat === null ||
    customerCoords?.lng === undefined ||
    customerCoords?.lng === null
  ) {
    return {
      estimatedPrepMinutes,
      estimatedTravelMinutes: null,
      estimatedTotalMinutes: null,
      distanceKm: null,
      etaBasis: "prep_only_no_user_coordinates",
    };
  }

  const straightLineKm = haversineDistanceKm(restaurantCoords, {
    lat: customerCoords.lat,
    lng: customerCoords.lng,
  });
  const roadDistanceKm = straightLineKm * ROAD_DISTANCE_FACTOR;
  const estimatedTravelMinutes = Math.max(
    MIN_TRAVEL_MINUTES,
    Math.round((roadDistanceKm / AVERAGE_DELIVERY_SPEED_KMH) * 60),
  );

  return {
    estimatedPrepMinutes,
    estimatedTravelMinutes,
    estimatedTotalMinutes: estimatedPrepMinutes + estimatedTravelMinutes,
    distanceKm: Number(roadDistanceKm.toFixed(2)),
    etaBasis: "haversine_estimate",
  };
}
