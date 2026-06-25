Feature: Players can exchange auto-encoded (binary schema) messages

  Background:
    Given the "signaling" backend is running


  Scenario: Auto-broadcast round-trips objects, repeated shapes, and object arrays
    Given "blue" is connected as "1u8fw4aph5ypt" and ready for game "4307bd86-e1df-41b8-b9df-e22afcf084bd"
    And "yellow" is connected as "h5yzwyizlwao" and ready for game "4307bd86-e1df-41b8-b9df-e22afcf084bd"
    And "green" is connected as "19yrzmetd2bn7" and ready for game "4307bd86-e1df-41b8-b9df-e22afcf084bd"

    Given "blue,yellow" are joined in a lobby
    When "green" connects to the lobby "3t3cfgcqup9e"
    And "blue" receives the network event "connected" with the argument "[Peer: 19yrzmetd2bn7]"
    And "yellow" receives the network event "connected" with the argument "[Peer: 19yrzmetd2bn7]"
    And "green" receives the network event "connected" with the argument "[Peer: 1u8fw4aph5ypt]"
    And "green" receives the network event "connected" with the argument "[Peer: h5yzwyizlwao]"

    # First message of this shape is sent self-describing (DEFINE); it must decode to the original object.
    When "blue" auto-broadcasts over the "reliable" channel:
      """
      { "type": "move", "x": 100, "y": 200 }
      """
    Then "yellow" receives the network event "message" with the arguments:
      """
      ["[Peer: 1u8fw4aph5ypt]", "reliable", { "type": "move", "x": 100, "y": 200 }]
      """
    And "green" receives the network event "message" with the arguments:
      """
      ["[Peer: 1u8fw4aph5ypt]", "reliable", { "type": "move", "x": 100, "y": 200 }]
      """

    # Second message of the same shape uses the compact (USE) form once the shape is acked; still decodes correctly.
    When "blue" auto-broadcasts over the "reliable" channel:
      """
      { "type": "move", "x": 101, "y": 199 }
      """
    Then "yellow" receives the network event "message" with the arguments:
      """
      ["[Peer: 1u8fw4aph5ypt]", "reliable", { "type": "move", "x": 101, "y": 199 }]
      """

    # Homogeneous array of objects (player list) exercises the TOArr element-key-elision path over a real data channel.
    When "blue" auto-broadcasts over the "reliable" channel:
      """
      { "type": "state", "players": [ { "id": 1, "x": 5, "y": 7 }, { "id": 2, "x": 10, "y": 14 } ] }
      """
    Then "yellow" receives the network event "message" with the arguments:
      """
      ["[Peer: 1u8fw4aph5ypt]", "reliable", { "type": "state", "players": [ { "id": 1, "x": 5, "y": 7 }, { "id": 2, "x": 10, "y": 14 } ] }]
      """
    And "green" receives the network event "message" with the arguments:
      """
      ["[Peer: 1u8fw4aph5ypt]", "reliable", { "type": "state", "players": [ { "id": 1, "x": 5, "y": 7 }, { "id": 2, "x": 10, "y": 14 } ] }]
      """


  Scenario: Interest-broadcast only reaches peers the predicate accepts
    Given "blue" is connected as "1u8fw4aph5ypt" and ready for game "4307bd86-e1df-41b8-b9df-e22afcf084bd"
    And "yellow" is connected as "h5yzwyizlwao" and ready for game "4307bd86-e1df-41b8-b9df-e22afcf084bd"
    And "green" is connected as "19yrzmetd2bn7" and ready for game "4307bd86-e1df-41b8-b9df-e22afcf084bd"

    Given "blue,yellow" are joined in a lobby
    When "green" connects to the lobby "3t3cfgcqup9e"
    And "blue" receives the network event "connected" with the argument "[Peer: 19yrzmetd2bn7]"
    And "green" receives the network event "connected" with the argument "[Peer: 1u8fw4aph5ypt]"
    And "yellow" receives the network event "connected" with the argument "[Peer: 19yrzmetd2bn7]"

    # blue sends only to yellow; green must never see it.
    When "blue" interest-broadcasts only to "yellow" over the "reliable" channel:
      """
      { "type": "whisper", "to": "yellow", "n": 7 }
      """
    Then "yellow" receives the network event "message" with the arguments:
      """
      ["[Peer: 1u8fw4aph5ypt]", "reliable", { "type": "whisper", "to": "yellow", "n": 7 }]
      """
    And "green" has not seen any "message" event
