# playwright-browser タスクが使うイメージ。公式イメージにはブラウザだけが入っているため、run-server を持つ playwright-core を足す
# 版はタスクがベースイメージのタグから決めて渡す
ARG BASE_IMAGE
FROM ${BASE_IMAGE}
ARG PLAYWRIGHT_VERSION
# playwright-core は依存がないため、版を指定すれば中身が決まる
RUN npm install --global --ignore-scripts --min-release-age=7 --registry=https://npm.flatt.tech/ "playwright-core@${PLAYWRIGHT_VERSION}"
