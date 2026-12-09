// OPIc-style practice questions (written for this app). Users can add their own in the app.
export const CATEGORIES = [
  { id: 'intro', name: '자기소개' },
  { id: 'home', name: '집 · 동네' },
  { id: 'leisure', name: '여가 · 취미' },
  { id: 'travel', name: '여행' },
  { id: 'unexpected', name: '돌발 주제' },
  { id: 'roleplay', name: '롤플레이' },
  { id: 'advanced', name: '비교 · 이슈 (고난도)' },
];

const Q = (id, cat, en, ko) => ({ id, cat, en, ko });

export const QUESTIONS = [
  Q('intro1', 'intro', "Let's start the interview now. Tell me a little bit about yourself.", '자기소개를 해 주세요.'),

  Q('home1', 'home', 'You indicated that you live in an apartment. Describe your home to me. What does it look like? How many rooms are there?', '사는 집을 묘사해 주세요. 어떻게 생겼고 방은 몇 개인가요?'),
  Q('home2', 'home', 'What is your favorite room in your home? Why do you like it, and what do you usually do there?', '집에서 가장 좋아하는 공간은 어디이고, 거기서 주로 뭘 하나요?'),
  Q('home3', 'home', 'Tell me about your neighborhood. What is it like? What kinds of places are there?', '사는 동네는 어떤 곳인가요? 어떤 장소들이 있나요?'),
  Q('home4', 'home', 'How has your home changed since you first moved in? Describe the changes in detail.', '처음 이사 왔을 때와 비교해 집이 어떻게 바뀌었나요?'),
  Q('home5', 'home', 'Tell me about a memorable experience you had with your neighbors.', '이웃과 있었던 기억에 남는 경험을 말해 주세요.'),
  Q('home6', 'home', 'What do you usually do to keep your home clean? Who does which chores?', '집안일은 어떻게 하나요? 누가 어떤 일을 맡나요?'),

  Q('leis1', 'leisure', 'You indicated that you like watching movies. What kinds of movies do you like? Why?', '어떤 영화를 좋아하나요? 이유는요?'),
  Q('leis2', 'leisure', 'Tell me about the last movie you saw. Who did you go with, and what happened?', '최근에 본 영화에 대해 말해 주세요. 누구랑 봤고 어땠나요?'),
  Q('leis3', 'leisure', 'You said you enjoy watching TV shows. Tell me about a show you like and why you enjoy it.', '좋아하는 TV 프로그램(드라마)과 그 이유를 말해 주세요.'),
  Q('leis4', 'leisure', 'You indicated that you listen to music. What kind of music do you like, and when do you usually listen to it?', '어떤 음악을 좋아하고 주로 언제 듣나요?'),
  Q('leis5', 'leisure', 'Tell me about a park you often go to. What does it look like, and what do you do there?', '자주 가는 공원은 어떤 곳이고 거기서 뭘 하나요?'),
  Q('leis6', 'leisure', 'You said you go jogging or walking. Describe your routine. Where, when, and with whom do you go?', '조깅/걷기 루틴을 말해 주세요. 어디서, 언제, 누구와 하나요?'),
  Q('leis7', 'leisure', 'Tell me about a café you like to go to. What is special about it?', '좋아하는 카페는 어디이고 뭐가 특별한가요?'),
  Q('leis8', 'leisure', 'Describe a memorable experience you had while doing one of your hobbies.', '취미 활동 중 기억에 남는 경험을 말해 주세요.'),
  Q('leis9', 'leisure', 'How did you first get interested in your hobby? How has it changed over time?', '그 취미를 처음 어떻게 시작했고, 시간이 지나며 어떻게 바뀌었나요?'),

  Q('trav1', 'travel', 'You indicated that you like to travel. Where do you like to go, and why?', '어디로 여행 가는 걸 좋아하고 이유는 뭔가요?'),
  Q('trav2', 'travel', 'What do you usually do to prepare for a trip? Describe the process step by step.', '여행 준비는 어떻게 하나요? 순서대로 말해 주세요.'),
  Q('trav3', 'travel', 'Tell me about a trip you took when you were young. Where did you go and what happened?', '어릴 때 갔던 여행 이야기를 해 주세요.'),
  Q('trav4', 'travel', 'Tell me about an unexpected problem you had while traveling. How did you handle it?', '여행 중 예상치 못한 문제가 있었던 경험과 해결 방법을 말해 주세요.'),
  Q('trav5', 'travel', 'Describe a famous place to visit in your country. What can people do there?', '한국에서 가볼 만한 유명한 곳을 소개해 주세요.'),

  Q('unex1', 'unexpected', 'Describe the weather in your country. How is it different in each season?', '한국의 날씨를 계절별로 묘사해 주세요.'),
  Q('unex2', 'unexpected', 'Tell me about the banks in your country. What do people usually do at a bank?', '한국의 은행은 어떤가요? 사람들은 은행에서 주로 무엇을 하나요?'),
  Q('unex3', 'unexpected', 'How do people in your country recycle? Describe the process.', '한국에서는 재활용을 어떻게 하나요?'),
  Q('unex4', 'unexpected', 'Tell me about a holiday in your country. What do people usually do on that day?', '한국의 명절 하나를 소개하고 사람들이 그날 뭘 하는지 말해 주세요.'),
  Q('unex5', 'unexpected', 'How do you usually use the internet? What websites or apps do you use most?', '인터넷을 주로 어떻게 쓰나요? 가장 많이 쓰는 앱은요?'),
  Q('unex6', 'unexpected', 'Tell me about public transportation in your city. How do you usually get around?', '사는 도시의 대중교통은 어떤가요? 주로 어떻게 이동하나요?'),
  Q('unex7', 'unexpected', 'What do you do to stay healthy? Tell me about your habits.', '건강을 위해 어떤 습관이 있나요?'),
  Q('unex8', 'unexpected', 'Tell me about a restaurant you like. What kind of food do they serve?', '좋아하는 식당과 그곳의 음식을 소개해 주세요.'),
  Q('unex9', 'unexpected', 'Describe a piece of technology you use every day. How has it changed your life?', '매일 쓰는 기술 제품과 그것이 삶을 어떻게 바꿨는지 말해 주세요.'),
  Q('unex10', 'unexpected', 'Tell me about the furniture in your home. Is there a piece you especially like?', '집에 있는 가구 중 특히 좋아하는 것을 말해 주세요.'),

  Q('role1', 'roleplay', "I'd like to give you a situation to act out. You want to see a movie with a friend this weekend. Call your friend and ask three or four questions to make plans.", '(롤플레이) 주말에 친구와 영화를 보려고 해요. 친구에게 전화해 계획을 세우기 위한 질문 3~4개를 하세요.'),
  Q('role2', 'roleplay', 'You are planning a trip and want to book a hotel. Call the hotel and ask three or four questions about the room and facilities.', '(롤플레이) 호텔에 전화해 객실과 시설에 대해 질문 3~4개를 하세요.'),
  Q('role3', 'roleplay', "I'm sorry, but there's a problem. You bought a new phone, but it doesn't work properly. Call the store, explain the situation, and suggest two or three ways to solve it.", '(롤플레이) 산 휴대폰이 고장났어요. 매장에 전화해 상황을 설명하고 해결책 2~3가지를 제안하세요.'),
  Q('role4', 'roleplay', "There's a problem. You can't go to the movie with your friend because something came up. Call your friend, explain the situation, and suggest alternatives.", '(롤플레이) 급한 일이 생겨 친구와 영화를 못 보게 됐어요. 전화해서 상황을 설명하고 대안을 제시하세요.'),
  Q('role5', 'roleplay', 'I also like to go to the park. Ask me three or four questions about the park I go to.', '(롤플레이) 면접관이 다니는 공원에 대해 질문 3~4개를 하세요.'),
  Q('role6', 'roleplay', 'Have you ever had a situation where you had to solve a problem like this? Tell me what happened and how you resolved it.', '(롤플레이 후속) 비슷한 문제를 해결해야 했던 경험을 말해 주세요.'),

  Q('adv1', 'advanced', 'Compare the homes people lived in when you were young with homes today. What has changed?', '어릴 때의 집과 요즘 집을 비교해 무엇이 바뀌었는지 말해 주세요.'),
  Q('adv2', 'advanced', 'How has the way people watch movies changed over the past ten years? What do you think about that change?', '지난 10년간 영화를 보는 방식이 어떻게 바뀌었고, 그 변화에 대한 생각은요?'),
  Q('adv3', 'advanced', 'What are some issues or concerns people have about using technology these days? Give examples.', '요즘 사람들이 기술 사용에 대해 갖는 우려는 무엇인가요? 예를 들어 주세요.'),
  Q('adv4', 'advanced', 'Talk about a recent news story related to the environment that caught your attention.', '최근 관심 있게 본 환경 관련 뉴스를 말해 주세요.'),
  Q('adv5', 'advanced', 'How have travel trends changed in your country recently? Why do you think so?', '최근 한국의 여행 트렌드는 어떻게 바뀌었고 그 이유는 뭐라고 생각하나요?'),
];
