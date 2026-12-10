# 도서관의 비밀 📚

부산소프트웨어마이스터고 신입생을 위한 3D 도서관 탐험 웹 게임입니다.
미션 6개를 해결해 열쇠를 모으고, 비밀의 방에서 선배들의 메시지와 추천도서를 확인한 뒤 책을 대출하면 끝나요. (약 3~5분)

## 폴더 구조

```
index.html          게임 화면
verify.html         (운영용) 완료 코드 확인 페이지
css/style.css       화면 디자인
js/main.js          게임 엔진 (3D, 이동, 대화, 미션 로직)
js/vendor/          three.js r187 (MIT 라이선스, 오프라인에서도 동작하도록 포함)
data/game.json      ★ 모든 대사·문제·선택지·정답·선배 메시지
```

## 내용 수정하기 (코드 몰라도 OK)

`data/game.json`만 고치면 됩니다.

| 바꾸고 싶은 것 | JSON 위치 |
|---|---|
| 구글폼 주소 | `meta.googleFormUrl` |
| 시작 대사 | `intro.lines` |
| 미션 이름·힌트 | `missions` |
| 흩어진 책 + 분류번호 정답 | `scatteredBooks` (`answer`는 서가 번호 "000"~"900") |
| 청구기호 미션 | `callNumber` |
| 규칙 위반 학생 상황·선택지 | `ruleBreakers` (`correct: true`가 정답) |
| 선배 퀴즈 / 게시판 퀴즈 / 대출 퀴즈 | `senior.questions`, `board.questions`, `ending.questions` |
| 선배 메시지·행사·추천도서 | `secretRoom` |
| 점수 규칙 | `scoring` (기본 100점, 오답 1회당 -5점, 최저 50점) |

- 퀴즈의 `answer`는 **0부터** 셉니다. 첫 번째 선택지가 정답이면 `0`.
- 수정 후 [jsonlint.com](https://jsonlint.com)에 붙여넣어 문법(쉼표, 따옴표)을 확인하세요. 문법이 틀리면 게임이 시작되지 않아요.
- ⚠️ 학교 관련 퀴즈와 선배 메시지는 **예시**입니다. 실제 정보와 구글폼으로 모은 메시지로 바꿔 주세요.

## 결과 수집 (개인정보 지침)

- 게임 사이트는 이름·학번을 **받지도, 저장하지도 않습니다.** (DB·localStorage·쿠키 없음)
- 클리어하면 결과 인증 화면에 `BSSM-1105-95-QJLFWP` 같은 **완료 코드**가 나오고, 버튼으로 구글폼으로 이동합니다.
- 구글폼 질문 예시: 학번 / 이름 / 완료 코드
- (선택) 완료 코드를 폼에 자동으로 채우려면: 구글폼 ⋮ → "미리 채워진 링크 가져오기" → 완료 코드 칸에 아무 글자나 넣고 링크 생성 → 링크 안의 `entry.123456789` 부분을 `meta.googleFormCodeEntry`에 넣으세요.
- 코드 형식: `접두어-월일-점수-확인문자6자리`. 운영진은 `verify.html`에 응답 코드를 붙여넣어 진짜 게임에서 나온 코드인지 확인할 수 있어요. (행사용 간단 확인이며, 보안용 인증은 아닙니다.)

## GitHub Pages로 배포하기

1. GitHub에서 새 저장소(public)를 만듭니다. 예: `library-game`
2. 이 폴더 안의 파일을 **전부** 저장소 최상단에 올립니다. (`index.html`이 맨 위에 있어야 해요)
   - 웹에서: *Add file → Upload files* 로 폴더째 드래그
   - 또는 터미널:
     ```bash
     git init && git add . && git commit -m "도서관 게임"
     git branch -M main
     git remote add origin https://github.com/<아이디>/library-game.git
     git push -u origin main
     ```
3. 저장소 **Settings → Pages → Build and deployment**
   Source: *Deploy from a branch*, Branch: `main` / `(root)` → **Save**
4. 1~2분 뒤 `https://<아이디>.github.io/library-game/` 로 접속됩니다.

## 내 컴퓨터에서 테스트하기 (맥)

`index.html`을 더블클릭하면 보안 정책 때문에 실행되지 않아요. 터미널에 아래 한 줄을 붙여넣으세요.
(다운로드 폴더에서 가장 최근 `library-game` 폴더를 자동으로 찾고, 이미 켜진 서버는 끄고 다시 켜요.)

```bash
lsof -ti:8000 | xargs kill 2>/dev/null; cd "$(ls -td ~/Downloads/library-game*/ | head -1)" && python3 -m http.server 8000
```

그다음 크롬에서 http://localhost:8000 접속 → 예전 화면이 보이면 `Cmd + Shift + R`(새로고침).
끌 때는 터미널에서 `Control + C`.

## 조작법

- 이동: W A S D / 방향키 (Shift: 달리기) · 모바일은 왼쪽 아래 조이스틱
- 둘러보기: 화면 드래그
- 말 걸기·조사: E / 스페이스 / 엔터 · 모바일은 화면의 버튼
- 퀴즈: 클릭하거나 숫자키 1~4
- 틀리면 그 선택지가 지워지고 다시 고를 수 있어요.

## 맵 배치 (js/main.js)

입구(남쪽) → 왼쪽 북카트, 검색 PC / 오른쪽 대출·반납대 → 가운데 열람실 책상 3개 → 서가 10개(000~900) → 북쪽 벽 비밀의 방.
게시판은 서쪽 벽, 선배는 동쪽 휴게 공간. 위치를 바꾸려면 `main.js`의 `DESK`, `CART`, `PC`, `BOARD` 좌표와 JSON의 `position`을 고치면 됩니다.
