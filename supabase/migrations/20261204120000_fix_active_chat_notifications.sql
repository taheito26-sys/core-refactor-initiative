-- Active merchant chat notifications must identify the exact room and message.
-- The old dedupe key was room+recipient, which could collapse later messages
-- and also left conversation_id NULL so opening a room could not mark them read.
CREATE OR REPLACE FUNCTION public.fn_chat_notify_new_message()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _member RECORD;
  _sender TEXT;
  _preview TEXT;
BEGIN
  IF NEW.type = 'system' THEN RETURN NEW; END IF;

  SELECT COALESCE(mp.display_name, p.full_name, 'Someone') INTO _sender
  FROM auth.users u
  LEFT JOIN public.merchant_profiles mp ON mp.user_id = u.id
  LEFT JOIN public.profiles p ON p.user_id = u.id
  WHERE u.id = NEW.sender_id
  LIMIT 1;

  _preview := CASE
    WHEN NEW.type = 'text' THEN NEW.content
    WHEN NEW.type = 'voice_note' THEN '🎙 Voice message'
    WHEN NEW.type = 'image' THEN '🖼 Image'
    WHEN NEW.type = 'file' THEN '📎 File'
    ELSE NEW.type::text
  END;

  FOR _member IN
    SELECT m.user_id
    FROM public.chat_room_members m
    WHERE m.room_id = NEW.room_id
      AND m.user_id <> NEW.sender_id
      AND m.removed_at IS NULL
      AND m.notification_level <> 'none'
      AND (m.is_muted = FALSE OR (m.muted_until IS NOT NULL AND m.muted_until < now()))
  LOOP
    INSERT INTO public.notifications (
      user_id, category, title, body, conversation_id, message_id,
      actor_id, entity_type, entity_id, target_path, target_entity_type,
      target_entity_id, dedupe_key
    )
    VALUES (
      _member.user_id, 'message', _sender, left(_preview, 80), NEW.room_id,
      NEW.id, NEW.sender_id, 'chat_message', NEW.id::text, '/chat',
      'chat_message', NEW.id::text,
      'chat:' || NEW.room_id::text || ':' || NEW.id::text || ':' || _member.user_id::text
    )
    ON CONFLICT DO NOTHING;
  END LOOP;

  RETURN NEW;
END;
$$;
