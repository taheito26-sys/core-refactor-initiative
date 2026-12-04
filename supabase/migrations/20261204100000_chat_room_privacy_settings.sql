-- Per-conversation privacy. Each row is one user's overrides for one room; a NULL column
-- means "use that user's global setting" (chat_user_privacy_settings), so rooms that were
-- never customised behave exactly as before.

CREATE TABLE IF NOT EXISTS public.chat_room_privacy_settings (
  user_id                       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  room_id                       UUID NOT NULL REFERENCES public.chat_rooms(id) ON DELETE CASCADE,
  hide_read_receipts            BOOLEAN,
  hide_typing                   BOOLEAN,
  notification_preview          TEXT CHECK (notification_preview IN ('full', 'sender_only', 'none')),
  show_sender_in_notification   BOOLEAN,
  screenshot_protection         BOOLEAN,
  watermark_enabled             BOOLEAN,
  forwarding_disabled           BOOLEAN,
  copy_disabled                 BOOLEAN,
  export_disabled               BOOLEAN,
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, room_id)
);

ALTER TABLE public.chat_room_privacy_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "room_privacy_self_select" ON public.chat_room_privacy_settings;
CREATE POLICY "room_privacy_self_select" ON public.chat_room_privacy_settings
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "room_privacy_self_write" ON public.chat_room_privacy_settings;
CREATE POLICY "room_privacy_self_write" ON public.chat_room_privacy_settings
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid() AND public.fn_is_chat_member(room_id, auth.uid()));

CREATE OR REPLACE FUNCTION public.chat_touch_room_privacy_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_chat_touch_room_privacy_updated_at ON public.chat_room_privacy_settings;
CREATE TRIGGER trg_chat_touch_room_privacy_updated_at
BEFORE UPDATE ON public.chat_room_privacy_settings
FOR EACH ROW
EXECUTE FUNCTION public.chat_touch_room_privacy_updated_at();

-- Read receipts: the room override wins over the global setting.
CREATE OR REPLACE FUNCTION public.chat_mark_room_read(
  _room_id UUID,
  _up_to_message_id UUID DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _me UUID := auth.uid();
  _hide_receipts BOOLEAN := FALSE;
  _room_hide BOOLEAN;
  _receipt_status TEXT := 'read';
BEGIN
  IF _me IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT hide_read_receipts
  INTO _hide_receipts
  FROM public.chat_user_privacy_settings
  WHERE user_id = _me;

  SELECT hide_read_receipts
  INTO _room_hide
  FROM public.chat_room_privacy_settings
  WHERE user_id = _me AND room_id = _room_id;

  IF COALESCE(_room_hide, _hide_receipts, FALSE) THEN
    _receipt_status := 'delivered';
  END IF;

  INSERT INTO public.chat_message_receipts (message_id, room_id, user_id, status, updated_at)
  SELECT m.id, _room_id, _me, _receipt_status, now()
  FROM public.chat_messages m
  WHERE m.room_id = _room_id
    AND m.is_deleted = FALSE
    AND (_up_to_message_id IS NULL OR m.created_at <= (SELECT created_at FROM public.chat_messages WHERE id = _up_to_message_id))
  ON CONFLICT (message_id, user_id)
  DO UPDATE SET
    status = CASE
      WHEN excluded.status = 'read' THEN 'read'
      WHEN chat_message_receipts.status = 'read' THEN 'read'
      ELSE excluded.status
    END,
    updated_at = now();

  UPDATE public.chat_room_members
  SET last_read_message_id = COALESCE(
        _up_to_message_id,
        (SELECT id FROM public.chat_messages WHERE room_id = _room_id AND is_deleted = FALSE ORDER BY created_at DESC LIMIT 1)
      ),
      last_read_at = now()
  WHERE room_id = _room_id
    AND user_id = _me;
END;
$$;

-- Typing indicator: the room override wins over the global setting.
CREATE OR REPLACE FUNCTION public.chat_set_typing(
  _room_id UUID,
  _is_typing BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _me UUID := auth.uid();
  _hide_typing BOOLEAN := FALSE;
  _room_hide BOOLEAN;
BEGIN
  IF NOT public.fn_is_chat_member(_room_id, _me) THEN
    RAISE EXCEPTION 'Not a member';
  END IF;

  SELECT hide_typing
  INTO _hide_typing
  FROM public.chat_user_privacy_settings
  WHERE user_id = _me;

  SELECT hide_typing
  INTO _room_hide
  FROM public.chat_room_privacy_settings
  WHERE user_id = _me AND room_id = _room_id;

  INSERT INTO public.chat_typing_state (room_id, user_id, is_typing, expires_at, updated_at)
  VALUES (
    _room_id,
    _me,
    CASE WHEN COALESCE(_room_hide, _hide_typing, FALSE) THEN FALSE ELSE _is_typing END,
    now() + interval '8 seconds',
    now()
  )
  ON CONFLICT (room_id, user_id) DO UPDATE
    SET is_typing = EXCLUDED.is_typing,
        expires_at = EXCLUDED.expires_at,
        updated_at = now();
END;
$$;
