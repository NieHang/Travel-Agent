'use client'
import { useQuery } from '@tanstack/react-query'
import { TripUIStateSchema, type TripUIState, type TripView } from '@autix/contracts'
import { api } from '@/features/auth/api-client'

export const uiStateKey = (id: string | null) => ['conversation-ui', id] as const

export function fetchUIState(id: string, signal?: AbortSignal): Promise<TripUIState> {
  return api(`/api/conversations/${encodeURIComponent(id)}/ui-state`, TripUIStateSchema, { signal })
}

export function hasItineraryPlan(trip: TripView | null | undefined): boolean {
  return Boolean(trip && (trip.days.length > 0 || trip.itineraryMarkdown))
}

export function useUIState(id: string | null) {
  return useQuery({
    queryKey: uiStateKey(id),
    enabled: id !== null,
    retry: false,
    queryFn: ({ signal }) => fetchUIState(id!, signal),
  })
}
