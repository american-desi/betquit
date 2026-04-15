// Shared DTO shapes. Mirror server/internal/api/types.go. Keep manually in
// sync — adding a code generator for seven types is overkill.

export interface Player {
  id: string;
  created_at: string;
  world_seed: number;
  total_entropy: number;
  session_count: number;
  total_playtime_seconds: number;
  last_session_at?: string;
  world_alive: boolean;
}

export type TileType = "soil" | "water" | "stone" | "forest" | "ruin";

export interface Tile {
  id: number;
  x: number;
  y: number;
  tile_type: TileType;
  entropy: number;
  growth_stage: number;
}

export interface World {
  width: number;
  height: number;
  tiles: Tile[];
}

export interface ActionRequest {
  player_id: string;
  action: string;
  tile_id?: number;
  x?: number;
  y?: number;
  metadata?: Record<string, unknown>;
}

export interface ActionResponse {
  entropy_delta: number;
  tile_entropy: number;
  total_entropy: number;
}

export interface Reflection {
  id: number;
  message: string;
  context?: string;
  shown_at: string;
}

export interface WSMessage {
  type: string;
  payload: unknown;
}

export interface TileUpdatePayload {
  tile_id: number;
  entropy: number;
  total: number;
  action: string;
}

export interface EntropyTotalPayload {
  total: number;
}
