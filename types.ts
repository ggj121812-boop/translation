
export interface TranscriptionPart {
  text: string;
  isUser: boolean;
  timestamp: number;
}

export enum SpeakerRole {
  ME = 'ME', // Korean
  OTHER = 'OTHER' // English
}
