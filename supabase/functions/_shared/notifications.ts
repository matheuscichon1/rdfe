import { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

export type NotificationEventType =
  | 'source_hash_changed'
  | 'layout_changed'
  | 'dead_letter';

export async function dispatchReviewerNotification(
  supabase: SupabaseClient,
  eventType: NotificationEventType,
  payload: Record<string, unknown>,
): Promise<void> {
  const { data: eventRow } = await supabase
    .from('notification_events')
    .insert({
      event_type: eventType,
      payload,
      delivered: false,
    })
    .select('id')
    .single();

  const webhookUrl = Deno.env.get('REVIEWER_WEBHOOK_URL');
  if (!webhookUrl) return;

  try {
    const resp = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event_type: eventType,
        timestamp: new Date().toISOString(),
        payload,
      }),
    });

    if (eventRow?.id) {
      await supabase
        .from('notification_events')
        .update({
          delivered: resp.ok,
          delivered_at: resp.ok ? new Date().toISOString() : null,
          error_message: resp.ok ? null : `HTTP ${resp.status}`,
        })
        .eq('id', eventRow.id);
    }
  } catch (err) {
    if (eventRow?.id) {
      await supabase
        .from('notification_events')
        .update({
          delivered: false,
          error_message: err instanceof Error ? err.message : String(err),
        })
        .eq('id', eventRow.id);
    }
  }
}
