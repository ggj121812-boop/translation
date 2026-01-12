
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { GoogleGenAI, Modality, LiveServerMessage } from '@google/genai';
import { decode, encode, decodeAudioData, createBlob } from './services/audioHelpers';
import { SpeakerRole } from './types';

const MODEL_NAME = 'gemini-2.5-flash-native-audio-preview-12-2025';

const App: React.FC = () => {
  const [isConnected, setIsConnected] = useState(false);
  const [activeSpeaker, setActiveSpeaker] = useState<SpeakerRole | null>(null);
  const [koreanText, setKoreanText] = useState('');
  const [englishText, setEnglishText] = useState('');
  const [status, setStatus] = useState('준비됨');

  const sessionRef = useRef<any>(null);
  const inputAudioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const audioSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const streamRef = useRef<MediaStream | null>(null);
  const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null);

  // Buffer for transcriptions
  const currentInputTranscription = useRef('');
  const currentOutputTranscription = useRef('');

  const stopAudio = useCallback(() => {
    audioSourcesRef.current.forEach(source => {
      try { source.stop(); } catch (e) {}
    });
    audioSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
  }, []);

  const startSession = async () => {
    if (isConnected) return;
    setStatus('연결 중...');
    
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY! });
      
      inputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      outputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });

      streamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true });

      const sessionPromise = ai.live.connect({
        model: MODEL_NAME,
        callbacks: {
          onopen: () => {
            setIsConnected(true);
            setStatus('대화 가능');
          },
          onmessage: async (message: LiveServerMessage) => {
            // Handle Transcriptions
            if (message.serverContent?.outputTranscription) {
              currentOutputTranscription.current += message.serverContent.outputTranscription.text;
              updateTranscriptionDisplay();
            } else if (message.serverContent?.inputTranscription) {
              currentInputTranscription.current += message.serverContent.inputTranscription.text;
              updateTranscriptionDisplay();
            }

            if (message.serverContent?.turnComplete) {
              currentInputTranscription.current = '';
              currentOutputTranscription.current = '';
            }

            // Handle Audio Output
            const base64Audio = message.serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
            if (base64Audio && outputAudioContextRef.current) {
              const ctx = outputAudioContextRef.current;
              nextStartTimeRef.current = Math.max(nextStartTimeRef.current, ctx.currentTime);
              const audioBuffer = await decodeAudioData(decode(base64Audio), ctx, 24000, 1);
              const source = ctx.createBufferSource();
              source.buffer = audioBuffer;
              source.connect(ctx.destination);
              source.addEventListener('ended', () => audioSourcesRef.current.delete(source));
              source.start(nextStartTimeRef.current);
              nextStartTimeRef.current += audioBuffer.duration;
              audioSourcesRef.current.add(source);
            }

            if (message.serverContent?.interrupted) {
              stopAudio();
            }
          },
          onerror: (e) => {
            console.error('Session Error:', e);
            setStatus('오류 발생');
          },
          onclose: () => {
            setIsConnected(false);
            setStatus('연결 종료');
          },
        },
        config: {
          responseModalities: [Modality.AUDIO],
          outputAudioTranscription: {},
          inputAudioTranscription: {},
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
          },
          systemInstruction: `You are a real-time travel interpreter. 
          When the user speaks Korean (SpeakerRole.ME context), immediately translate to natural English speech and text. 
          When the companion speaks English (SpeakerRole.OTHER context), immediately translate to natural Korean speech and text. 
          Speak clearly and loudly for seniors. Provide only the translation in the audio output.`,
        },
      });

      sessionRef.current = await sessionPromise;

      // Microphone processing
      const source = inputAudioContextRef.current.createMediaStreamSource(streamRef.current);
      scriptProcessorRef.current = inputAudioContextRef.current.createScriptProcessor(4096, 1, 1);
      scriptProcessorRef.current.onaudioprocess = (e) => {
        if (sessionRef.current && activeSpeaker !== null) {
          const inputData = e.inputBuffer.getChannelData(0);
          const pcmBlob = createBlob(inputData);
          sessionRef.current.sendRealtimeInput({ media: pcmBlob });
        }
      };
      source.connect(scriptProcessorRef.current);
      scriptProcessorRef.current.connect(inputAudioContextRef.current.destination);

    } catch (error) {
      console.error('Failed to start session:', error);
      setStatus('연결 실패');
    }
  };

  const updateTranscriptionDisplay = () => {
    // In a bidirectional model, we rely on the system instruction to distinguish.
    // For visual simplicity, we'll update the boxes based on who is speaking.
    if (activeSpeaker === SpeakerRole.ME) {
      if (currentInputTranscription.current) setKoreanText(currentInputTranscription.current);
      if (currentOutputTranscription.current) setEnglishText(currentOutputTranscription.current);
    } else if (activeSpeaker === SpeakerRole.OTHER) {
      if (currentInputTranscription.current) setEnglishText(currentInputTranscription.current);
      if (currentOutputTranscription.current) setKoreanText(currentOutputTranscription.current);
    }
  };

  useEffect(() => {
    startSession();
    return () => {
      sessionRef.current?.close();
      inputAudioContextRef.current?.close();
      outputAudioContextRef.current?.close();
    };
  }, []);

  const handleSpeakerPress = (role: SpeakerRole) => {
    stopAudio();
    setActiveSpeaker(role);
    setStatus(role === SpeakerRole.ME ? '한국어 통역 중...' : 'English Interpreting...');
  };

  const handleSpeakerRelease = () => {
    setActiveSpeaker(null);
    setStatus('대화 가능');
  };

  return (
    <div className="flex flex-col h-screen w-full select-none overflow-hidden">
      {/* Top Section - Other Person (English) */}
      <div 
        className={`flex-1 flex flex-col items-center justify-center p-8 transition-colors duration-300 ${activeSpeaker === SpeakerRole.OTHER ? 'bg-blue-600' : 'bg-blue-900'} relative`}
      >
        <div className="absolute top-4 left-0 w-full text-center">
          <span className="bg-blue-700 px-4 py-1 rounded-full text-xl font-bold uppercase tracking-widest opacity-80">Other Person (English)</span>
        </div>
        
        <div className="w-full text-center mb-8 px-4 overflow-y-auto max-h-[40%] flex items-center justify-center">
          <p className="text-4xl md:text-6xl font-black leading-tight drop-shadow-lg">
            {englishText || "Ready to listen..."}
          </p>
        </div>

        <button
          onMouseDown={() => handleSpeakerPress(SpeakerRole.OTHER)}
          onMouseUp={handleSpeakerRelease}
          onMouseLeave={handleSpeakerRelease}
          onTouchStart={() => handleSpeakerPress(SpeakerRole.OTHER)}
          onTouchEnd={handleSpeakerRelease}
          className={`w-32 h-32 md:w-48 md:h-48 rounded-full flex items-center justify-center shadow-2xl transform active:scale-95 transition-all ${activeSpeaker === SpeakerRole.OTHER ? 'bg-white text-blue-600 scale-110' : 'bg-blue-500 text-white'}`}
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-16 w-16 md:h-24 md:w-24" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
          </svg>
        </button>
      </div>

      {/* Divider / Status bar */}
      <div className="h-2 w-full bg-white shadow-lg z-10"></div>
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20">
        <div className="bg-white text-black px-6 py-2 rounded-full font-bold shadow-xl border-4 border-gray-200 text-xl whitespace-nowrap">
           {status}
        </div>
      </div>

      {/* Bottom Section - Me (Korean) */}
      <div 
        className={`flex-1 flex flex-col items-center justify-center p-8 transition-colors duration-300 ${activeSpeaker === SpeakerRole.ME ? 'bg-emerald-600' : 'bg-emerald-900'} relative`}
      >
        <div className="absolute bottom-4 left-0 w-full text-center">
          <span className="bg-emerald-700 px-4 py-1 rounded-full text-xl font-bold uppercase tracking-widest opacity-80">나 (한국어)</span>
        </div>

        <button
          onMouseDown={() => handleSpeakerPress(SpeakerRole.ME)}
          onMouseUp={handleSpeakerRelease}
          onMouseLeave={handleSpeakerRelease}
          onTouchStart={() => handleSpeakerPress(SpeakerRole.ME)}
          onTouchEnd={handleSpeakerRelease}
          className={`w-32 h-32 md:w-48 md:h-48 rounded-full flex items-center justify-center shadow-2xl transform active:scale-95 transition-all ${activeSpeaker === SpeakerRole.ME ? 'bg-white text-emerald-600 scale-110' : 'bg-emerald-500 text-white'}`}
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-16 w-16 md:h-24 md:w-24" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
          </svg>
        </button>

        <div className="w-full text-center mt-8 px-4 overflow-y-auto max-h-[40%] flex items-center justify-center">
          <p className="text-4xl md:text-6xl font-black leading-tight drop-shadow-lg">
            {koreanText || "말씀하세요..."}
          </p>
        </div>
      </div>
    </div>
  );
};

export default App;
