import { Alert } from 'react-native';
import { useCallback, useRef, useState } from 'react';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import * as Speech from 'expo-speech';

export function useVoiceInput(onFinalText: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [partial, setPartial] = useState('');
  const finalRef = useRef(onFinalText);
  finalRef.current = onFinalText;

  useSpeechRecognitionEvent('start', () => setListening(true));
  useSpeechRecognitionEvent('end', () => setListening(false));
  useSpeechRecognitionEvent('result', (event) => {
    const text = event.results[0]?.transcript ?? '';
    setPartial(text);
    if (event.isFinal && text.trim()) {
      setPartial('');
      finalRef.current(text.trim());
    }
  });
  useSpeechRecognitionEvent('error', (event) => {
    setListening(false);
    setPartial('');
    if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
      Alert.alert('Mikrofon izni', 'Sesli komut icin mikrofon ve konusma tanima izni gerekli. Klavyeyle de yazabilirsiniz.');
    } else if (event.error === 'no-speech' || event.error === 'speech-timeout') {
      Alert.alert('Ses duyulamadi', 'Tekrar deneyip mikrofona daha yakin konusabilirsiniz.');
    }
  });

  const start = useCallback(async () => {
    try {
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Izin gerekli', 'Sesli komut icin mikrofon izni vermeniz gerekiyor.');
        return;
      }
      if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
        Alert.alert('Ses tanima yok', 'Bu cihazda konusma tanima hizmeti bulunamadi. Klavyeyle yazabilirsiniz.');
        return;
      }
      ExpoSpeechRecognitionModule.start({
        lang: 'tr-TR',
        interimResults: true,
        continuous: false,
        maxAlternatives: 1,
        addsPunctuation: false,
      });
    } catch {
      Alert.alert('Ses tanima baslatilamadi', 'Lutfen tekrar deneyin veya klavyeyle yazin.');
    }
  }, []);

  const stop = useCallback(() => {
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      /* yoksay */
    }
  }, []);

  return { listening, partial, start, stop };
}

export function speak(text: string, enabled: boolean) {
  if (!enabled || !text) return;
  try {
    Speech.stop();
    Speech.speak(text, { language: 'tr-TR', rate: 1.0, pitch: 1.0 });
  } catch {
    /* yoksay */
  }
}

export function stopSpeaking() {
  try {
    Speech.stop();
  } catch {
    /* yoksay */
  }
}
