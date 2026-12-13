Feature: Email preview contrast
  Scenario: HTML email keeps its colours on a light canvas
    Given the browser is in dark mode
    When I preview the HTML email fixture
    Then the email body has a readable light canvas and the headers stay dark

  Scenario: Plain text stays readable in the dark viewer
    Given the browser is in dark mode
    When I preview the plain text email fixture
    Then the plain text body stays readable on the dark canvas
