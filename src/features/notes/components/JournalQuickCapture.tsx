import { useEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ImagePlus, Loader2, Mic, ScanText, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { extractTextFromImage } from '@/services/ledgerImport/fileReaders/imageReader';

export type JournalQuickMode = 'voice' | 'photo' | 'scan';

interface JournalQuickCaptureProps {
  open: boolean;
  mode: JournalQuickMode | null;
  onClose: () => void;
  onUseText: (text: string) => void;
}

type SpeechRecognitionResultLike = {
  isFinal: boolean;
  0: { transcript: string };
};

type SpeechRecognitionEventLike = {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
};

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

export function JournalQuickCapture({ open, mode, onClose, onUseText }: JournalQuickCaptureProps) {
  const t = useT();
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [voiceUnsupported, setVoiceUnsupported] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const finalTextRef = useRef('');

  const isVoice = mode === 'voice';
  const title = isVoice ? t('journalVoiceTitle') : mode === 'scan' ? t('journalScanTitle') : t('journalPhotoTitle');
  const hint = isVoice
    ? t('journalVoiceHint')
    : mode === 'scan'
      ? t('journalScanHint')
      : t('journalPhotoHint');

  useEffect(() => {
    // Closing the sheet or switching mode must always release the microphone.
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setListening(false);
    if (!open) return;
    setText('');
    setVoiceUnsupported(false);
    setPreview(null);
    setReading(false);
    setError(null);
    finalTextRef.current = '';
  }, [open, mode]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  const toggleVoice = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const speechWindow = window as SpeechWindow;
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setVoiceUnsupported(true);
      return;
    }

    const recognition = new Recognition();
    recognition.lang = t.lang === 'ar' ? 'ar-QA' : 'en-US';
    recognition.continuous = true;
    recognition.interimResults = true;
    finalTextRef.current = text ? `${text} ` : '';

    recognition.onresult = event => {
      let interim = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result.isFinal) finalTextRef.current += `${result[0].transcript} `;
        else interim += result[0].transcript;
      }
      setText(`${finalTextRef.current}${interim}`.trim());
    };
    recognition.onerror = () => {
      setListening(false);
      setVoiceUnsupported(true);
    };
    recognition.onend = () => setListening(false);

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      setListening(false);
      setVoiceUnsupported(true);
    }
  };

  const readImage = async (file: File) => {
    setPreview(URL.createObjectURL(file));
    setReading(true);
    setError(null);
    setText('');
    try {
      const result = await extractTextFromImage(file);
      if (!result.text) {
        setError(t('journalOcrEmpty'));
        return;
      }
      setText(result.text);
    } catch (err) {
      console.error('Journal image OCR failed', err);
      setError(t('journalOcrFailed'));
    } finally {
      setReading(false);
    }
  };

  const insert = () => {
    if (!text.trim()) {
      toast.error(t('journalVoiceEmpty'));
      return;
    }
    onUseText(text.trim());
    onClose();
  };

  return (
    <DialogPrimitive.Root open={open && mode !== null} onOpenChange={value => { if (!value) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="journal-capture-overlay" />
        <DialogPrimitive.Content className="journal-capture-sheet">
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">{hint}</DialogPrimitive.Description>

          <div className="journal-capture-head">
            <div>
              <span className="journal-capture-kicker">{t('journalQuickActions')}</span>
              <h2>{title}</h2>
            </div>
            <button type="button" className="journal-capture-close" onClick={onClose} aria-label={t('journalClose')}>
              <X />
            </button>
          </div>

          <p className="journal-capture-hint">{hint}</p>

          {isVoice ? (
            <div className="journal-voice">
              <button
                type="button"
                className={cn('journal-voice-button', listening && 'is-listening')}
                onClick={toggleVoice}
                aria-label={listening ? t('journalVoiceStop') : t('journalVoiceStart')}
              >
                {listening ? <Square /> : <Mic />}
              </button>
              <span className="journal-voice-state">
                {listening ? t('journalVoiceListening') : t('journalVoiceStart')}
              </span>
              {voiceUnsupported && <p className="journal-capture-note">{t('journalVoiceUnsupported')}</p>}
              <textarea
                className="journal-capture-text"
                value={text}
                onChange={event => setText(event.target.value)}
                placeholder={t('journalVoiceEmpty')}
                aria-label={t('journalVoiceTitle')}
                dir="auto"
                rows={5}
              />
            </div>
          ) : (
            <div className="journal-image-capture">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                capture={mode === 'scan' ? 'environment' : undefined}
                className="sr-only"
                onChange={event => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void readImage(file);
                }}
              />
              {preview ? (
                <div className="journal-image-preview">
                  <img src={preview} alt="" />
                  {reading && (
                    <span className="journal-image-reading">
                      <Loader2 className="animate-spin" /> {t('journalReadingImage')}
                    </span>
                  )}
                </div>
              ) : (
                <button type="button" className="journal-image-drop" onClick={() => fileInputRef.current?.click()}>
                  {mode === 'scan' ? <ScanText /> : <ImagePlus />}
                  <span>{mode === 'scan' ? t('journalTakePhoto') : t('journalChooseImage')}</span>
                </button>
              )}
              {preview && (
                <button type="button" className="journal-image-change" onClick={() => fileInputRef.current?.click()}>
                  {mode === 'scan' ? t('journalTakePhoto') : t('journalChooseImage')}
                </button>
              )}
              {error && <p className="journal-capture-error">{error}</p>}
              {!reading && text && (
                <>
                  <label className="journal-capture-label" htmlFor="journal-ocr-text">{t('journalExtractedText')}</label>
                  <textarea
                    id="journal-ocr-text"
                    className="journal-capture-text"
                    value={text}
                    onChange={event => setText(event.target.value)}
                    dir="auto"
                    rows={5}
                  />
                </>
              )}
            </div>
          )}

          <div className="journal-capture-actions">
            <button type="button" className="journal-capture-cancel" onClick={onClose}>{t('journalCancel')}</button>
            <button type="button" className="journal-capture-insert" onClick={insert} disabled={!text.trim() || reading}>
              {t('journalInsertNote')}
            </button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
