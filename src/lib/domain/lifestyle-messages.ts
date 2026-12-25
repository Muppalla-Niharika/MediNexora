export interface LifestyleCategorySample {
  key: 'morning' | 'water' | 'walking' | 'evening' | 'night';
  label: string;
  simpleExamples: string[];
  funnyExamples: string[];
}

/**
 * Friendly, optional, non-medical lifestyle notification samples.
 * Strictly separated from medicine and appointment reminders.
 */
export const LIFESTYLE_CATEGORIES: LifestyleCategorySample[] = [
  {
    key: 'morning',
    label: 'Morning check-in',
    simpleExamples: [
      'Good morning. Start your day with a glass of water and breakfast.',
      'Morning check-in: have you had your breakfast yet?',
    ],
    funnyExamples: [
      'Good morning! Have you woken up? Go freshen up and get yourself a glass of milk!',
      'Hey sleepyhead! Rise and shine — breakfast is waiting.',
    ],
  },
  {
    key: 'water',
    label: 'Water reminders',
    simpleExamples: [
      'Water check: pause for a glass of water.',
      'When was the last time you had some water?',
    ],
    funnyExamples: [
      'Your phone is hydrated with battery. What about you? Take a sip of water!',
      'Your body needs water too, not just your phone needs charging!',
    ],
  },
  {
    key: 'walking',
    label: 'Walking & activity',
    simpleExamples: [
      'Activity reminder: take a short walk or stretch if it suits your day.',
      'A gentle stretch or walk might be a nice break right now.',
    ],
    funnyExamples: [
      'You have been sitting for a while. How about stretching your legs?',
      'Today’s walking goal is still politely waiting for you!',
    ],
  },
  {
    key: 'evening',
    label: 'Evening check-in',
    simpleExamples: [
      'Evening check-in: remember your evening water and calm break.',
      'How was your day? Take a moment to check in with yourself.',
    ],
    funnyExamples: [
      'It is evening already! Time to pause screens and grab some water.',
      'You survived another busy day. Treat yourself to a glass of water!',
    ],
  },
  {
    key: 'night',
    label: 'Night wind-down',
    simpleExamples: [
      'Getting late — time to complete your bedtime routine.',
      'Time to slow down and get some rest.',
    ],
    funnyExamples: [
      'Scrolling for "5 more minutes" never ends in 5 minutes. Get some rest!',
      'Your pillow has been waiting patiently all day.',
    ],
  },
];
