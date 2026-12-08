// Prompt để nhân viên dán vào ChatGPT / Gemini / Claude: AI soạn câu hỏi từ nội dung CTKM theo đúng định dạng "Dán đề" hoặc file Excel mẫu.
// Giữ đồng bộ với quy tắc đọc trong quizFile.ts (rowsToItems) và PasteSheet (parseQuizText).

export const AI_PROMPT_STEPS = [
  'Mở ChatGPT, Gemini hoặc Claude.',
  'Bấm “Chép prompt” ở dưới (chọn Dán đề hoặc Excel), dán vào khung chat.',
  'Thay [số câu] nếu cần, rồi dán nội dung CTKM vào cuối prompt (chữ hoặc ảnh chụp đã đọc thành chữ).',
  'Chép kết quả AI trả về và dán vào ô “Dán đề” trong app (hoặc lưu thành file .csv để nhập Excel).',
];

/** Prompt A: xuất theo định dạng ô Dán đề */
export const PROMPT_DAN_DE = [
  'Bạn là chuyên viên đào tạo bán hàng. Từ nội dung chương trình khuyến mãi (CTKM) bên dưới, hãy soạn bài test trắc nghiệm cho nhân viên bán hàng.',
  '',
  'YÊU CẦU NỘI DUNG',
  '- Số câu: [số câu, ví dụ 10]. Tối đa 100 câu.',
  '- Chỉ dùng thông tin có trong CTKM. Không tự bịa giá, quà, điều kiện hay thời hạn. Thiếu thông tin thì bỏ qua ý đó, không đoán.',
  '- Câu hỏi ngắn gọn, mỗi câu chỉ kiểm tra một ý: giá, quà tặng, điều kiện áp dụng, cách thanh toán, trường hợp không được áp dụng.',
  '- Phương án nhiễu phải hợp lý (sai số tiền, sai điều kiện) và không được lộ đáp án.',
  '- Trộn các loại câu: chọn 1 đáp án, chọn nhiều đáp án, đúng/sai, điền chỗ trống. Có thể chia đều hoặc tự cân đối.',
  '- Mỗi câu từ 2 đến 4 phương án (tối đa 8). Đáp án đúng phải đúng chắc chắn theo CTKM.',
  '- Câu quan trọng: thêm (x2) ở cuối dòng câu hỏi để tính gấp đôi điểm.',
  '- Sau mỗi câu, thêm một dòng “Giải thích:” ngắn (1 câu).',
  '',
  'ĐỊNH DẠNG XUẤT — BẮT BUỘC chép đúng mẫu sau. Không thêm lời dẫn, không dùng bảng markdown, không đặt trong khối code:',
  '',
  'Câu 1: <nội dung câu hỏi> (x2)',
  'A. <phương án>',
  '*B. <phương án đúng>',
  'C. <phương án>',
  'Giải thích: <giải thích ngắn>',
  '',
  'Câu 2: <nội dung câu hỏi>',
  '...',
  '',
  'QUY TẮC ĐÁNH DẤU',
  '- Chọn 1 đáp án: chỉ 1 phương án có dấu * ở đầu.',
  '- Chọn nhiều đáp án: mọi phương án đúng đều có dấu * (ví dụ *A. và *C.).',
  '- Đúng/Sai: 2 phương án “A. Đúng” và “B. Sai”, dấu * ở đáp án đúng.',
  '- Điền chỗ trống: viết ___ vào chỗ trống trong câu hỏi, KHÔNG có phương án A/B/C. Thêm dòng:',
  '  Đáp án: <đáp án ô 1> / <cách ghi khác cùng được chấp nhận> | <đáp án ô 2>',
  '  Dấu / để liệt kê các cách ghi đều đúng, dấu | ngăn cách các ô.',
  '- Mỗi câu cách nhau một dòng trống.',
  '- Không đánh số lại theo kiểu khác, không thêm tiêu đề hay ghi chú ngoài đề.',
  '',
  'Trước khi xuất, tự kiểm tra lại: mỗi câu có đúng dấu * và khớp với CTKM.',
  '',
  '=== NỘI DUNG CTKM ===',
  '(dán CTKM vào đây)',
].join('\n');

/** Prompt B: xuất CSV đúng cột file mẫu (Nhập file Excel) */
export const PROMPT_EXCEL = [
  'Bạn là chuyên viên đào tạo bán hàng. Từ nội dung chương trình khuyến mãi (CTKM) bên dưới, hãy soạn bài test trắc nghiệm và xuất dưới dạng CSV đúng cột của file mẫu.',
  '',
  'YÊU CẦU NỘI DUNG',
  '- Số câu: [số câu, ví dụ 10]. Tối đa 100 câu.',
  '- Chỉ dùng thông tin có trong CTKM. Không tự bịa giá, quà, điều kiện hay thời hạn.',
  '- Trộn các loại câu: Chọn 1, Chọn nhiều, Đúng/Sai, Điền chỗ trống.',
  '- Mỗi câu từ 2 đến 8 phương án. Đáp án phải đúng chắc chắn theo CTKM.',
  '',
  'ĐỊNH DẠNG XUẤT — CSV, đúng 14 cột theo thứ tự này (dòng đầu là tiêu đề):',
  'STT,Loại câu,Câu hỏi,Phương án A,Phương án B,Phương án C,Phương án D,Phương án E,Phương án F,Phương án G,Phương án H,Đáp án đúng,Điểm,Giải thích',
  '',
  'QUY TẮC TỪNG CỘT',
  '- STT: 1, 2, 3...',
  '- Loại câu: đúng một trong các giá trị: Chọn 1 | Chọn nhiều | Đúng/Sai | Điền chỗ trống',
  '- Câu hỏi: nội dung câu hỏi. Với Điền chỗ trống, viết ___ tại chỗ trống.',
  '- Phương án A–H: để trống nếu không dùng. Với Đúng/Sai và Điền chỗ trống, để trống toàn bộ cột này.',
  '- Đáp án đúng:',
  '  - Chọn 1: một chữ cái, ví dụ B',
  '  - Chọn nhiều: các chữ cái cách nhau dấu phẩy, ví dụ "A, C"',
  '  - Đúng/Sai: Đúng hoặc Sai',
  '  - Điền chỗ trống: các ô cách nhau dấu |, cách ghi cùng đúng cách nhau dấu /, ví dụ: ống đồng / bộ ống đồng | 500.000',
  '- Điểm: 1 hoặc 2 (câu quan trọng ghi 2).',
  '- Giải thích: 1 câu ngắn, có thể để trống.',
  '',
  'Mọi ô có dấu phẩy phải đặt trong dấu ngoặc kép. Xuất toàn bộ trong MỘT khối code, ghi nhãn csv ở dòng mở khối.',
  '',
  '=== NỘI DUNG CTKM ===',
  '(dán CTKM vào đây)',
].join('\n');

/** Hai prompt hiển thị trong app: tiêu đề, mô tả, nội dung và nhãn khi chép */
export const AI_PROMPTS = [
  { key: 'dan-de', title: 'Prompt 1: Xuất theo ô Dán đề', desc: 'Dùng với nút Dán đề', label: 'prompt Dán đề', text: PROMPT_DAN_DE },
  { key: 'excel', title: 'Prompt 2: Xuất file Excel (CSV)', desc: 'Dùng với Nhập file Excel', label: 'prompt Excel', text: PROMPT_EXCEL },
];
