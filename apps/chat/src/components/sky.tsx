/** The cloud bank is anchored to the portrait so it follows the available height. */
export function Sky() {
  return (
    <div className="sky" aria-hidden="true">
      <svg
        className="sky-bank"
        viewBox="0 0 500 128"
        preserveAspectRatio="none"
      >
        <path
          fill="white"
          opacity=".6"
          d="M0 24Q42 1 68 53Q111 36 137 77Q192 61 216 98H312Q345 54 388 66Q399 25 445 33Q463 0 500 5V128H0Z"
        />
        <path
          fill="var(--bg-primary)"
          d="M0 57Q38 43 67 82Q102 62 135 92Q161 78 187 95Q218 80 250 84Q277 78 311 93Q348 70 383 84Q405 49 444 68Q460 39 500 43V128H0Z"
        />
      </svg>
      <svg className="sky-details" viewBox="0 0 480 280">
        <g fill="#fff" opacity=".88">
          <path d="M-20 77C-35 77 -35 61 -23 58Q-9 51 7 54C10 17 61 12 68 50Q92 45 99 65Q105 77 86 77Z" />
          <path d="M395 119Q394 99 417 100C423 71 462 70 469 96Q491 91 499 110Q503 126 488 126H405Q395 126 395 119" />
          <path d="M345 34Q345 27 355 27Q362 9 376 22Q389 22 390 34Z" />
        </g>
        <g className="sky-stars" strokeLinejoin="round" strokeWidth="2.5">
          <path
            fill="#ffcf4e"
            stroke="#694641"
            d="M111 87Q113 102 124 104Q112 107 111 121Q108 108 97 105Q108 102 111 87Z"
          />
          <path
            fill="#ffcf4e"
            stroke="#694641"
            d="M371 136Q373 152 385 154Q373 157 371 173Q368 157 356 155Q369 151 371 136Z"
          />
          <path
            fill="#ff92a5"
            stroke="#824456"
            d="M348 51Q351 60 357 61Q350 63 348 72Q346 64 339 62Q346 59 348 51Z"
          />
        </g>
        <g fill="#fff">
          <path d="M82 149q2 11 11 12q-9 1-11 12q-1-10-10-12q9-2 10-12M401 59q2 10 10 11q-8 1-10 11q-1-10-10-11q9-2 10-11" />
          <circle cx="133" cy="60" r="3.5" />
          <circle cx="122" cy="145" r="2.5" />
          <circle cx="397" cy="144" r="3" />
          <circle cx="58" cy="125" r="4" />
        </g>
      </svg>
    </div>
  );
}

export function Wordmark() {
  return (
    <span className="wordmark">
      <svg viewBox="0 0 38 38" width="32" height="32" aria-hidden="true">
        <path
          d="M16 4Q19 0 22 6L25 12L32 13Q38 14 33 19L28 24L29 31Q29 37 23 34L17 30L10 33Q4 35 6 28L8 22L3 16Q-1 11 6 11L13 10Z"
          fill="#ffcf50"
          stroke="currentColor"
          strokeWidth="2.3"
          strokeLinejoin="round"
        />
        <path
          d="M14 16v2m9-1v2m-7 2q2 3 5 .5"
          stroke="currentColor"
          strokeWidth="2.3"
          strokeLinecap="round"
          fill="none"
        />
      </svg>
      Lumen
    </span>
  );
}
