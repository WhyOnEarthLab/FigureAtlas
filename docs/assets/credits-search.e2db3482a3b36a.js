// The credit register is static: normalize article text only when first searched.
// Keep initial rendering and the no-JavaScript view free of indexing work.
(function () {
  'use strict';
  var input = document.querySelector('label input[type="search"]');
  var count = document.querySelector('label span');
  var articles = document.querySelectorAll('main article');
  var texts = [];
  var previous = null;

  input.addEventListener('input', function () {
    var query = input.value.trim().toLowerCase();
    if (query === previous) return;
    previous = query;
    var matches = 0;
    for (var i = 0; i < articles.length; i++) {
      if (query && texts[i] === undefined) texts[i] = articles[i].textContent.toLowerCase();
      var visible = !query || texts[i].indexOf(query) !== -1;
      if (articles[i].hidden === visible) articles[i].hidden = !visible;
      if (visible) matches++;
    }
    count.textContent = matches + ' \u56fe\u9875';
  });
})();
