/* MoaTalk v5.8 — /test/moatalk/ 전용 동네생활 샘플 글 (본판 moatalk/ 에는 로드되지 않음)
   · 모든 샘플 글은 제목 앞에 [테스트] 표기 · ts-post-8 은 📊 투표 글(선택지 3개·기존 득표 5명)
   · 저장 키: moa_test_community_v1 (본판 moa_community_v1 과 완전 분리)
   · 사진 경로는 /test/assets/ 안의 사진만 사용 (../assets/... → /test/assets/...) */
window.MOA_COMMUNITY_SEED = [
  {
    id: 'ts-post-1', cat: 'food', region: '경기도 안산시 단원구',
    title: '[테스트] 고잔동 새로 생긴 국밥집 다녀왔어요',
    body: '어제 점심에 가 봤는데 국물이 깔끔하고 고기가 두툼해요.\n김치도 직접 담그신 맛이라 밥 두 공기 먹었습니다. 점심시간엔 줄 서니 조금 일찍 가세요!',
    photo: '../assets/catalog/hansik/dwaeji_gukbap.webp', shopId: 'gukbap', shopName: '어머니 손맛 국밥집',
    authorId: 'ts-u1', authorName: '고잔동 이웃', authorRole: 'guest',
    createdAt: '2027-01-01T08:40:00+09:00', updatedAt: null,
    likes: ['ts-u2', 'ts-u3', 'ts-u4', 'ts-u5'],
    comments: [
      { id: 'ts-cm-1', authorId: 'ts-u2', authorName: '프레시마트 사장님', authorRole: 'owner', body: '저도 어제 가 봤는데 국물이 정말 깔끔하더라고요!', createdAt: '2027-01-01T08:55:00+09:00', hidden: false },
      { id: 'ts-cm-2', authorId: 'ts-u3', authorName: '초지동 주민', authorRole: 'guest', body: '가격도 착한가요? 주말에 가 보려고요.', createdAt: '2027-01-01T09:05:00+09:00', hidden: false }
    ],
    status: 'visible', pinned: false
  },
  {
    id: 'ts-post-2', cat: 'deal', region: '경기도 안산시 단원구',
    title: '[테스트] 오늘까지 프레시마트 딸기 2박스 특가예요',
    body: '오늘 하루만 딸기 2박스 9,900원이에요. 수량이 많지 않아서 오전에 오시는 걸 추천해요.\n우리동네 모아 포인트 적립도 그대로 돼요.',
    photo: '', shopId: 'freshmart', shopName: '우리동네 프레시마트',
    authorId: 'ts-u2', authorName: '프레시마트 사장님', authorRole: 'owner',
    createdAt: '2027-01-01T09:15:00+09:00', updatedAt: null,
    likes: ['ts-u1', 'ts-u3', 'ts-u4', 'ts-u5', 'ts-u6'],
    comments: [
      { id: 'ts-cm-3', authorId: 'ts-u4', authorName: '원곡동 살아요', authorRole: 'guest', body: '방금 다녀왔어요. 진짜 싱싱해요 👍', createdAt: '2027-01-01T09:32:00+09:00', hidden: false }
    ],
    status: 'visible', pinned: false
  },
  {
    id: 'ts-post-3', cat: 'ask', region: '경기도 안산시 단원구',
    title: '[테스트] 주말에 부모님 모시고 갈 안산 맛집 있을까요?',
    body: '어머니 환갑 맞아서 주말 점심에 모시고 가려고 해요. 주차 편하고 조용한 곳이면 좋겠어요. 추천 부탁드려요!',
    photo: '', shopId: '', shopName: '',
    authorId: 'ts-u3', authorName: '초지동 주민', authorRole: 'guest',
    createdAt: '2026-12-31T20:30:00+09:00', updatedAt: null,
    likes: ['ts-u1', 'ts-u5'],
    comments: [
      { id: 'ts-cm-4', authorId: 'ts-u1', authorName: '고잔동 이웃', authorRole: 'guest', body: '고잔동 국밥집은 주차장 있고 조용해요. 부모님 모시고 가기 좋아요.', createdAt: '2026-12-31T21:02:00+09:00', hidden: false },
      { id: 'ts-cm-5', authorId: 'ts-u6', authorName: '달콤 베이커리 사장님', authorRole: 'owner', body: '점심 드시고 저희 빵집 들러 주세요 😊', createdAt: '2027-01-01T08:10:00+09:00', hidden: false }
    ],
    status: 'visible', pinned: false
  },
  {
    id: 'ts-post-4', cat: 'review', region: '경기도 안산시 단원구',
    title: '[테스트] 동네 세탁소 수선 맡겨봤어요 (방문후기)',
    body: '바지 단 줄이기 맡겼는데 다음 날 바로 찾았어요. 가격도 5,000원이었고 친절하셨어요.\n가까워서 앞으로 자주 이용할 것 같아요.',
    photo: '', shopId: '', shopName: '',
    authorId: 'ts-u4', authorName: '원곡동 살아요', authorRole: 'guest',
    createdAt: '2026-12-31T14:05:00+09:00', updatedAt: null,
    likes: ['ts-u1', 'ts-u3', 'ts-u5'],
    comments: [],
    status: 'visible', pinned: false
  },
  {
    id: 'ts-post-5', cat: 'food', region: '경기도 안산시 단원구',
    title: '[테스트] 원곡동 분식집 떡볶이·김밥 후기',
    body: '오랜만에 들렀는데 떡볶이 양념이 딱 적당해요. 김밥도 재료가 꽉 차 있고요. 아이들이 좋아해요.',
    photo: '', shopId: '', shopName: '',
    authorId: 'ts-u1', authorName: '고잔동 이웃', authorRole: 'guest',
    createdAt: '2026-12-30T12:20:00+09:00', updatedAt: null,
    likes: ['ts-u4'],
    comments: [
      { id: 'ts-cm-6', authorId: 'ts-u3', authorName: '초지동 주민', authorRole: 'guest', body: '여기 순대도 맛있어요!', createdAt: '2026-12-30T13:00:00+09:00', hidden: false }
    ],
    status: 'visible', pinned: false
  },
  {
    id: 'ts-post-6', cat: 'deal', region: '경기도 안산시 단원구',
    title: '[테스트] 동네 베이커리 소금빵 오후 3시 굽기 시간',
    body: '매일 오후 3시에 소금빵이 나와요. 갓 구운 걸 드시고 싶으면 3시 딱 맞춰 오세요!',
    photo: '', shopId: 'bakery', shopName: '달콤 동네 베이커리',
    authorId: 'ts-u6', authorName: '달콤 베이커리 사장님', authorRole: 'owner',
    createdAt: '2026-12-30T09:05:00+09:00', updatedAt: null,
    likes: ['ts-u2', 'ts-u4'],
    comments: [],
    status: 'visible', pinned: false
  },
  {
    id: 'ts-post-7', cat: 'ask', region: '경기도 수원시 영통구',
    title: '[테스트] 수원 영통구 카페 추천 부탁드려요',
    body: '영통에 출장 왔는데 조용히 노트북 할 만한 카페가 있을까요? (다른 동네 샘플 글 — 지역 필터 확인용)',
    photo: '', shopId: '', shopName: '',
    authorId: 'ts-u5', authorName: '수원 이웃', authorRole: 'guest',
    createdAt: '2026-12-31T10:00:00+09:00', updatedAt: null,
    likes: [],
    comments: [],
    status: 'visible', pinned: false
  },
  {
    id: 'ts-post-8', cat: 'ask', region: '경기도 안산시 단원구',
    title: '[테스트] 이번 주말 가족 외식, 어디가 좋을까요?',
    body: '투표로 골라 주세요. 많이 나온 곳으로 가 보려고요!',
    photo: '', shopId: '', shopName: '',
    authorId: 'ts-u3', authorName: '초지동 주민', authorRole: 'guest',
    createdAt: '2027-01-01T09:40:00+09:00', updatedAt: null,
    likes: ['ts-u1'], comments: [],
    poll: {
      question: '이번 주말 가족 외식 메뉴는?',
      options: [ { id: 'o1', text: '국밥·탕' }, { id: 'o2', text: '고기구이' }, { id: 'o3', text: '파스타·피자' } ],
      multi: false, days: 0, closesAt: null,
      createdAt: '2027-01-01T09:40:00+09:00',
      votes: { 'ts-u1': ['o1'], 'ts-u2': ['o2'], 'ts-u4': ['o1'], 'ts-u5': ['o3'], 'ts-u6': ['o2'] }
    },
    status: 'visible', pinned: false
  }
];
