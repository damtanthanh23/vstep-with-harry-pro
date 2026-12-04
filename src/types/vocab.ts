import { VocabItem } from '../data/b1VocabData';

export type VocabDeckCategoryType = '15_topics' | 'exam_test' | 'custom_topic' | 'untagged';

export interface ExtendedVocabItem extends Omit<VocabItem, 'cefr'> {
  cefr: 'B1' | 'B2' | 'C1';
  collocations?: string;
  note?: string;
  isMastered?: boolean;
  deckId?: string;
  srsLevel?: number;
  addedAt?: number;
  examSection?: string;
  linkedTestId?: string;
  linkedTestTitle?: string;
}

export interface UserVocabDeck {
  id: string;
  name: string;
  title?: string;
  description?: string;
  icon?: string;
  folderId?: string;
  isCustom?: boolean;
  visibility?: 'private' | 'public';
  authorId?: string;
  authorName?: string;
  categoryType?: VocabDeckCategoryType;
  categoryTag?: string;
  officialTopicCode?: string;
  linkedTestId?: string;
  linkedTestTitle?: string;
  customTopicTag?: string;
  isPinned?: boolean;
  itemCount?: number;
  items?: ExtendedVocabItem[];
  words?: any[];
  createdAt: number;
  updatedAt: number;
}

export interface UserVocabFolder {
  id: string;
  name: string;
  description?: string;
  deckIds?: string[];
  createdAt: number;
}

export interface VocabRoadmap {
  id: string;
  title: string;
  category: '15_topics' | 'exam_parts' | 'levels';
  difficulty: number; // 1 to 5
  totalDecks: number;
  totalWords: number;
  description: string;
  isPinned?: boolean;
  tags: string[];
  sampleItems: ExtendedVocabItem[];
}

export const EMOJI_ICON_OPTIONS = [
  '📚', '📖', '📝', '✏️', '📕', '⭐', '🎯', '💡', '🔥', '💎', '🎓', '🌟'
];

export const OFFICIAL_15_TOPICS: string[] = [
  '01 Personal Identification',
  '02 House, Home And Local Area',
  '03 Daily Life & Free Time',
  '04 Free Time, Entertainment',
  '05 Travel & Transport',
  '06 Relations With Other People',
  '07 Health & Body Care',
  '08 Education & Study',
  '09 Shopping & Services',
  '10 Food & Drink',
  '11 Services (Bank, Post, Hotel)',
  '12 Places & Locations',
  '13 Language & Communication',
  '14 Weather & Environment',
  '15 Science & Technology',
];

export const COMMUNITY_DECKS: UserVocabDeck[] = [
  {
    id: 'comm_deck_1',
    name: 'Top 50 Cụm Từ Bẫy Nghe VSTEP B1-B2',
    description: 'Được đóng gói bởi Giảng viên VSTEP, gom các từ đồng âm và từ dễ nhầm lẫn.',
    icon: '🎧',
    itemCount: 50,
    createdAt: Date.now() - 86400000 * 5,
    updatedAt: Date.now() - 86400000 * 2,
    items: [
      {
        id: 'cm1_1',
        word: 'receipt',
        phonetic: '/rɪˈsiːt/',
        partOfSpeech: 'n',
        meaningVi: 'hóa đơn, biên lai',
        exampleEn: 'Keep your receipt in case you need to return the item.',
        exampleVi: 'Hãy giữ lại biên lai phòng khi bạn cần trả lại hàng.',
        topic: '08 Shopping',
        cefr: 'B1',
        collocations: 'keep the receipt, sales receipt',
        note: 'Âm p câm, hay bị nhầm lẫn với recipe',
      },
      {
        id: 'cm1_2',
        word: 'recipe',
        phonetic: '/ˈres.ɪ.pi/',
        partOfSpeech: 'n',
        meaningVi: 'công thức nấu ăn',
        exampleEn: 'Can you share the recipe for this delicious apple pie?',
        exampleVi: 'Bạn có thể chia sẻ công thức cho món bánh táo ngon này không?',
        topic: '09 Food And Drink',
        cefr: 'B1',
        collocations: 'follow a recipe, secret recipe',
        note: 'Phát âm 3 âm tiết',
      },
      {
        id: 'cm1_3',
        word: 'borrow',
        phonetic: '/ˈbɒr.əʊ/',
        partOfSpeech: 'v',
        meaningVi: 'mượn (từ ai)',
        exampleEn: 'Can I borrow your English dictionary for a moment?',
        exampleVi: 'Tôi có thể mượn từ điển tiếng Anh của bạn một lát không?',
        topic: 'Services',
        cefr: 'B1',
        collocations: 'borrow money, borrow books',
        note: 'Tránh nhầm với lend (cho mượn)',
      },
      {
        id: 'cm1_4',
        word: 'lend',
        phonetic: '/lend/',
        partOfSpeech: 'v',
        meaningVi: 'cho mượn, cho vay',
        exampleEn: 'The bank refused to lend him any money.',
        exampleVi: 'Ngân hàng từ chối cho anh ấy vay tiền.',
        topic: 'Services',
        cefr: 'B1',
        collocations: 'lend a hand, lend money',
        note: 'lend someone something / lend something to someone',
      },
    ],
  },
  {
    id: 'comm_deck_2',
    name: '100 Từ Vựng Thư Tín & Email Công Việc B1',
    description: 'Từ vựng viết email gửi giáo viên, quản lý, xin nghỉ phép, phàn nàn dịch vụ.',
    icon: '📝',
    itemCount: 100,
    createdAt: Date.now() - 86400000 * 12,
    updatedAt: Date.now() - 86400000 * 3,
    items: [
      {
        id: 'cm2_1',
        word: 'enquiry',
        phonetic: '/ɪnˈkwaɪə.ri/',
        partOfSpeech: 'n',
        meaningVi: 'sự hỏi han, yêu cầu thông tin',
        exampleEn: 'We received your enquiry regarding course fees.',
        exampleVi: 'Chúng tôi đã nhận được câu hỏi của bạn về học phí khóa học.',
        topic: 'Services',
        cefr: 'B1',
        collocations: 'make an enquiry, reply to an enquiry',
        note: 'Rất thông dụng trong Writing Part 1',
      },
      {
        id: 'cm2_2',
        word: 'confirm',
        phonetic: '/kənˈfɜːm/',
        partOfSpeech: 'v',
        meaningVi: 'xác nhận, khẳng định lại',
        exampleEn: 'Please write back to confirm your attendance at the dinner.',
        exampleVi: 'Vui lòng hồi âm để xác nhận sự có mặt của bạn tại bữa tối.',
        topic: 'Services',
        cefr: 'B1',
        collocations: 'confirm a booking, confirm details',
        note: 'Xuất hiện trong cả 4 kỹ năng',
      },
    ],
  },
  {
    id: 'comm_deck_3',
    name: 'Từ Vựng Đời Sống & Mua Sắm (Shopping & Food)',
    description: 'Tất tần tật từ vựng về siêu thị, giá cả, thanh toán, gọi món nhà hàng.',
    icon: '🛒',
    itemCount: 75,
    createdAt: Date.now() - 86400000 * 20,
    updatedAt: Date.now() - 86400000 * 7,
    items: [
      {
        id: 'cm3_1',
        word: 'discount',
        phonetic: '/ˈdɪs.kaʊnt/',
        partOfSpeech: 'n',
        meaningVi: 'giảm giá, chiết khấu',
        exampleEn: 'Students can get a 10% discount on all books.',
        exampleVi: 'Sinh viên được giảm giá 10% cho tất cả các loại sách.',
        topic: '08 Shopping',
        cefr: 'B1',
        collocations: 'special discount, offering discounts',
        note: 'Listening Part 1 thường có câu hỏi tính toán giá sau giảm',
      },
      {
        id: 'cm3_2',
        word: 'ingredient',
        phonetic: '/ɪnˈɡriː.di.ənt/',
        partOfSpeech: 'n',
        meaningVi: 'thành phần, nguyên liệu món ăn',
        exampleEn: 'Fresh vegetables are essential ingredients for a healthy salad.',
        exampleVi: 'Rau tươi là nguyên liệu thiết yếu cho món salad lành mạnh.',
        topic: '09 Food And Drink',
        cefr: 'B1',
        collocations: 'fresh ingredients, key ingredient',
        note: 'Reading Part 3 về ẩm thực',
      },
    ],
  },
];
